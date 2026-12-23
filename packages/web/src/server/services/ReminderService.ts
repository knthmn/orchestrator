import { randomUUID } from "node:crypto";

import { and, asc, eq, isNull, lte } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import {
  type ReminderDto,
  ReminderId,
  REMINDER_MAX_MINUTES,
} from "@/definitions/reminder.defn";
import type { Cradle } from "@/server/cradle";
import { reminderTable } from "@/server/database/reminder.schema";

type Deps = Pick<Cradle, "database" | "desks" | "logger">;

export type ReminderRow = typeof reminderTable.$inferSelect;

export type ReminderTimeError =
  | { type: "ONE_TIME_REQUIRED" }
  | { type: "INVALID_TIME" }
  | { type: "TIME_IN_PAST" }
  | { type: "TIME_TOO_FAR" };

export type ReminderCancelError =
  | { type: "REMINDER_NOT_FOUND" }
  | { type: "REMINDER_DELIVERED" };

const OffsetTime = z.union([
  z.iso.datetime({ offset: true }),
  z.iso.datetime({ offset: true, precision: -1 }),
]);

export function reminderTime(
  input: { at?: string | undefined; inMinutes?: number | undefined },
  now: Date,
): Result<Date, ReminderTimeError> {
  if ((input.at === undefined) === (input.inMinutes === undefined)) {
    return err({ type: "ONE_TIME_REQUIRED" });
  }
  let dueAt: Date;
  if (input.at === undefined) {
    dueAt = new Date(now.getTime() + (input.inMinutes ?? 0) * 60_000);
  } else {
    const at = OffsetTime.safeParse(input.at.trim());
    if (!at.success) return err({ type: "INVALID_TIME" });
    dueAt = new Date(at.data);
  }
  if (Number.isNaN(dueAt.getTime())) return err({ type: "INVALID_TIME" });
  if (dueAt <= now) return err({ type: "TIME_IN_PAST" });
  if (dueAt.getTime() - now.getTime() > REMINDER_MAX_MINUTES * 60_000) {
    return err({ type: "TIME_TOO_FAR" });
  }
  return ok(dueAt);
}

const pending = and(
  isNull(reminderTable.deliveredAt),
  isNull(reminderTable.cancelledAt),
);

const waiting = and(pending, isNull(reminderTable.claimedAt));

export class ReminderService {
  constructor(private readonly deps: Deps) {}

  async create(input: {
    id?: string;
    agentId: string;
    message: string;
    dueAt: Date;
  }): Promise<ReminderRow> {
    const id = input.id ?? randomUUID();
    const [created] = await this.deps.database
      .insert(reminderTable)
      .values({
        id,
        agentId: input.agentId,
        message: input.message,
        dueAt: input.dueAt,
      })
      .onConflictDoNothing()
      .returning();
    const row = created ?? (await this.#get(id));
    if (row === undefined) throw new Error("The reminder is missing");
    return row;
  }

  async list(agentId: string): Promise<ReminderRow[]> {
    return this.deps.database
      .select()
      .from(reminderTable)
      .where(and(eq(reminderTable.agentId, agentId), waiting))
      .orderBy(asc(reminderTable.dueAt), asc(reminderTable.id));
  }

  async cancel(
    id: string,
    options: { agentId?: string } = {},
  ): Promise<Result<void, ReminderCancelError>> {
    if (!ReminderId.safeParse(id).success)
      return err({ type: "REMINDER_NOT_FOUND" });
    const row = await this.#get(id);
    if (
      row === undefined ||
      (options.agentId !== undefined && row.agentId !== options.agentId)
    ) {
      return err({ type: "REMINDER_NOT_FOUND" });
    }
    const [cancelled] = await this.deps.database
      .update(reminderTable)
      .set({ cancelledAt: new Date() })
      .where(and(eq(reminderTable.id, id), waiting))
      .returning({ id: reminderTable.id });
    if (cancelled !== undefined) return ok(undefined);
    const current = await this.#get(id);
    return current !== undefined && current.cancelledAt === null
      ? err({ type: "REMINDER_DELIVERED" })
      : ok(undefined);
  }

  async due(now: Date): Promise<ReminderRow[]> {
    return this.deps.database
      .select()
      .from(reminderTable)
      .where(and(lte(reminderTable.dueAt, now), pending))
      .orderBy(asc(reminderTable.dueAt), asc(reminderTable.id));
  }

  async nearest(): Promise<Date | undefined> {
    const [row] = await this.deps.database
      .select({ dueAt: reminderTable.dueAt })
      .from(reminderTable)
      .where(pending)
      .orderBy(asc(reminderTable.dueAt))
      .limit(1);
    return row?.dueAt;
  }

  async deliver(reminder: ReminderRow): Promise<void> {
    const { database, desks, logger } = this.deps;
    const [claimed] = await database
      .update(reminderTable)
      .set({ claimedAt: new Date() })
      .where(and(eq(reminderTable.id, reminder.id), pending))
      .returning();
    if (claimed === undefined) return;
    const requestId = `reminder:${claimed.id}`;
    let sent;
    try {
      sent = await desks.send(claimed.agentId, {
        content: claimed.message,
        requestId,
        from: { type: "reminder", reminderId: claimed.id },
      });
    } catch (error) {
      if ((await desks.recorded(claimed.agentId, requestId)) === undefined)
        await this.#set(claimed.id, { claimedAt: null });
      throw error;
    }
    if (sent.isOk()) {
      await this.#set(claimed.id, { deliveredAt: new Date() });
      return;
    }
    if (
      sent.error.type === "AGENT_ARCHIVED" ||
      sent.error.type === "AGENT_NOT_FOUND"
    ) {
      await this.#set(claimed.id, { cancelledAt: new Date() });
      return;
    }
    await this.#set(claimed.id, { claimedAt: null });
    // Logs a reminder ID and an error type, not the message.
    // bearer:disable javascript_lang_logger_leak
    logger.warn(
      { reminderId: claimed.id, reason: sent.error.type },
      "Could not deliver a reminder; the next tick tries again",
    );
  }

  async #get(id: string): Promise<ReminderRow | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(reminderTable)
      .where(eq(reminderTable.id, id));
    return row;
  }

  async #set(
    id: string,
    values: Partial<
      Pick<ReminderRow, "claimedAt" | "deliveredAt" | "cancelledAt">
    >,
  ): Promise<void> {
    await this.deps.database
      .update(reminderTable)
      .set(values)
      .where(eq(reminderTable.id, id));
  }
}

export function toReminderDto(
  reminder: ReminderRow,
  redact: (text: string) => string,
): ReminderDto {
  return {
    id: reminder.id,
    message: redact(reminder.message),
    dueAt: reminder.dueAt,
  };
}
