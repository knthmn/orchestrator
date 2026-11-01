import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  TriggerCreator,
  TriggerDto,
  TriggerLogEntry,
  TriggerMessage,
  TriggerRunDto,
  TriggerRunStatus,
  TriggerSchedule,
  TriggerTestDto,
} from "@/definitions/trigger.defn";
import {
  checkSchedule,
  describeSchedule,
  nextRunAfter,
  sameRuns,
} from "@/lib/triggerSchedule";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  secretTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import {
  triggerRunTable,
  triggerTable,
  triggerTargetTable,
} from "@/server/database/trigger.schema";
import type { AgentRow } from "@/server/services/AgentService";
import {
  checkHandler,
  type HandlerEvent,
  type HandlerOptions,
  runHandler,
} from "@/server/triggers/handlerSandbox";
import { checkHost } from "@/server/triggers/hosts";

type Deps = Pick<Cradle, "database" | "desks" | "secrets" | "logger">;

export type TriggerRow = typeof triggerTable.$inferSelect;
export type TriggerRunRow = typeof triggerRunTable.$inferSelect;

export type Trigger = TriggerRow & {
  targets: AgentRow[];
  secretKeys: string[];
};

export type TriggerInput = {
  name: string;
  schedule: TriggerSchedule;
  targetIds: string[];
  message: string | null;
  handler: string | null;
  allowedHosts: string[];
  secretKeys: string[];
};

export type TriggerChanges = {
  [K in keyof TriggerInput]?: TriggerInput[K] | undefined;
};

export type TriggerError =
  | { type: "TRIGGER_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "MESSAGE_OR_HANDLER" }
  | { type: "INVALID_HANDLER"; data: { message: string } }
  | { type: "INVALID_SCHEDULE"; data: { message: string } }
  | { type: "INVALID_TIME_ZONE" }
  | { type: "RUN_AT_IN_PAST" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "AGENT_ARCHIVED" }
  | { type: "SECRET_NOT_FOUND"; data: { key: string } }
  | { type: "RUN_NOT_FOUND" }
  | { type: "INVALID_HOST"; data: { host: string } };

export function scheduleRunKey(scheduledFor: Date): string {
  return `schedule:${scheduledFor.toISOString()}`;
}

export const TRIGGER_SENDER_PREFIX = (name: string) => `[trigger ${name}]`;

export class TriggerService {
  fetch: HandlerOptions["fetch"] = undefined;

  constructor(private readonly deps: Deps) {}

  async list(
    options: { targetAgentId?: string | undefined } = {},
  ): Promise<Trigger[]> {
    const rows =
      options.targetAgentId === undefined
        ? await this.deps.database
            .select()
            .from(triggerTable)
            .where(isNull(triggerTable.deletedAt))
            .orderBy(asc(triggerTable.name))
        : (
            await this.deps.database
              .select({ trigger: triggerTable })
              .from(triggerTable)
              .innerJoin(
                triggerTargetTable,
                and(
                  eq(triggerTargetTable.triggerId, triggerTable.id),
                  eq(triggerTargetTable.agentId, options.targetAgentId),
                ),
              )
              .where(isNull(triggerTable.deletedAt))
              .orderBy(asc(triggerTable.name))
          ).map((row) => row.trigger);
    return this.#withDetails(rows);
  }

  async get(id: string): Promise<Result<Trigger, TriggerError>> {
    const [row] = await this.deps.database
      .select()
      .from(triggerTable)
      .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)));
    return this.#one(row);
  }

  async getByName(name: string): Promise<Result<Trigger, TriggerError>> {
    const [row] = await this.deps.database
      .select()
      .from(triggerTable)
      .where(and(eq(triggerTable.name, name), isNull(triggerTable.deletedAt)));
    return this.#one(row);
  }

  async create(
    input: TriggerInput,
    createdBy: TriggerCreator,
    options: { id?: string; now?: Date } = {},
  ): Promise<Result<Trigger, TriggerError>> {
    const id = options.id ?? randomUUID();
    if (options.id !== undefined) {
      const existing = await this.get(id);
      if (existing.isOk()) return existing;
    }
    const now = options.now ?? new Date();
    const checked = await this.#check(input, now, true);
    if (checked.isErr()) return err(checked.error);
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx.insert(triggerTable).values({
          id,
          name: input.name,
          kind: "schedule",
          message: input.message,
          handler: input.handler,
          allowedHosts: checked.value.hosts,
          state: null,
          createdBy,
          failing: false,
          schedule: input.schedule,
          nextRunAt: checked.value.nextRunAt,
        });
        await setTargets(tx, id, input.targetIds);
        await setGrants(tx, id, checked.value.secretIds);
      });
    } catch (error) {
      if (uniqueViolation(error) === "trigger_name_live_index") {
        return err({ type: "NAME_TAKEN" });
      }
      if (uniqueViolation(error) === "trigger_pkey") return this.get(id);
      throw error;
    }
    return this.get(id);
  }

  async update(
    id: string,
    changes: TriggerChanges,
    options: { now?: Date } = {},
  ): Promise<Result<Trigger, TriggerError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const current = existing.value;
    const merged: TriggerInput = {
      name: changes.name ?? current.name,
      schedule: changes.schedule ?? current.schedule,
      targetIds: changes.targetIds ?? current.targets.map((agent) => agent.id),
      message:
        changes.message !== undefined ? changes.message : current.message,
      handler:
        changes.handler !== undefined ? changes.handler : current.handler,
      allowedHosts: changes.allowedHosts ?? current.allowedHosts,
      secretKeys: changes.secretKeys ?? current.secretKeys,
    };
    if (changes.message != null && changes.handler === undefined) {
      merged.handler = null;
    }
    if (changes.handler != null && changes.message === undefined) {
      merged.message = null;
    }
    const now = options.now ?? new Date();
    const waiting =
      current.nextRunAt === null
        ? undefined
        : await this.#runByKey(current.id, scheduleRunKey(current.nextRunAt));
    const scheduleChanged =
      changes.schedule !== undefined &&
      !sameRuns(changes.schedule, current.schedule) &&
      waiting?.status !== "pending";
    const checked = await this.#check(merged, now, scheduleChanged, {
      targetsChanged: changes.targetIds !== undefined,
    });
    if (checked.isErr()) return err(checked.error);
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx
          .update(triggerTable)
          .set({
            name: merged.name,
            message: merged.message,
            handler: merged.handler,
            allowedHosts: checked.value.hosts,
            schedule: merged.schedule,
            ...(scheduleChanged ? { nextRunAt: checked.value.nextRunAt } : {}),
            updatedAt: now,
          })
          .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)));
        if (changes.targetIds !== undefined) {
          await setTargets(tx, id, changes.targetIds);
        }
        if (changes.secretKeys !== undefined) {
          await setGrants(tx, id, checked.value.secretIds);
        }
      });
    } catch (error) {
      if (uniqueViolation(error) === "trigger_name_live_index") {
        return err({ type: "NAME_TAKEN" });
      }
      throw error;
    }
    return this.get(id);
  }

  async pause(id: string): Promise<Result<Trigger, TriggerError>> {
    await this.deps.database
      .update(triggerTable)
      .set({ pausedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(triggerTable.id, id),
          isNull(triggerTable.pausedAt),
          isNull(triggerTable.deletedAt),
        ),
      );
    return this.get(id);
  }

  async resume(
    id: string,
    now = new Date(),
  ): Promise<Result<Trigger, TriggerError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const trigger = existing.value;
    const waiting =
      trigger.nextRunAt === null
        ? undefined
        : await this.#runByKey(trigger.id, scheduleRunKey(trigger.nextRunAt));
    const nextRunAt =
      waiting?.status === "pending"
        ? trigger.nextRunAt
        : trigger.schedule.type === "once"
          ? new Date(
              Math.max(Date.parse(trigger.schedule.runAt), now.getTime()),
            )
          : nextRunAfter(trigger.schedule, now);
    await this.deps.database
      .update(triggerTable)
      .set({ pausedAt: null, nextRunAt, updatedAt: now })
      .where(eq(triggerTable.id, id));
    return this.get(id);
  }

  async delete(id: string): Promise<Result<void, TriggerError>> {
    const deleted = await this.deps.database
      .update(triggerTable)
      .set({ deletedAt: new Date(), nextRunAt: null, updatedAt: new Date() })
      .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)))
      .returning({ id: triggerTable.id });
    return deleted.length === 0
      ? err({ type: "TRIGGER_NOT_FOUND" })
      : ok(undefined);
  }

  async resetState(id: string): Promise<Result<Trigger, TriggerError>> {
    await this.deps.database
      .update(triggerTable)
      .set({ state: null, updatedAt: new Date() })
      .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)));
    return this.get(id);
  }

  async runs(triggerId: string, limit: number): Promise<TriggerRunRow[]> {
    return this.deps.database
      .select()
      .from(triggerRunTable)
      .where(eq(triggerRunTable.triggerId, triggerId))
      .orderBy(desc(triggerRunTable.startedAt), desc(triggerRunTable.id))
      .limit(limit);
  }

  async run(runId: string): Promise<Result<TriggerRunRow, TriggerError>> {
    const [row] = await this.deps.database
      .select()
      .from(triggerRunTable)
      .where(eq(triggerRunTable.id, runId));
    return row === undefined ? err({ type: "RUN_NOT_FOUND" }) : ok(row);
  }

  async due(now: Date): Promise<Trigger[]> {
    const rows = await this.deps.database
      .select()
      .from(triggerTable)
      .where(
        and(
          lte(triggerTable.nextRunAt, now),
          isNull(triggerTable.pausedAt),
          isNull(triggerTable.deletedAt),
        ),
      )
      .orderBy(asc(triggerTable.nextRunAt));
    return this.#withDetails(rows);
  }

  async nearestRun(): Promise<Date | undefined> {
    const [row] = await this.deps.database
      .select({ next: triggerTable.nextRunAt })
      .from(triggerTable)
      .where(
        and(
          isNotNull(triggerTable.nextRunAt),
          isNull(triggerTable.pausedAt),
          isNull(triggerTable.deletedAt),
        ),
      )
      .orderBy(asc(triggerTable.nextRunAt))
      .limit(1);
    return row?.next ?? undefined;
  }

  async advance(
    trigger: Trigger,
    scheduledFor: Date,
    status: TriggerRunStatus,
    now: Date,
  ): Promise<boolean> {
    const at = eq(triggerTable.nextRunAt, scheduledFor);
    if (trigger.schedule.type === "once") {
      if (status === "delivered" || status === "empty") {
        const deleted = await this.deps.database
          .update(triggerTable)
          .set({ deletedAt: now, nextRunAt: null })
          .where(and(eq(triggerTable.id, trigger.id), at))
          .returning({ id: triggerTable.id });
        return deleted.length > 0;
      }
      const updated = await this.deps.database
        .update(triggerTable)
        .set({ nextRunAt: null })
        .where(and(eq(triggerTable.id, trigger.id), at))
        .returning({ id: triggerTable.id });
      return updated.length > 0;
    }
    const updated = await this.deps.database
      .update(triggerTable)
      .set({ nextRunAt: nextRunAfter(trigger.schedule, now) })
      .where(and(eq(triggerTable.id, trigger.id), at))
      .returning({ id: triggerTable.id });
    return updated.length > 0;
  }

  async fire(
    trigger: Trigger,
    event: HandlerEvent,
    runKey: string,
    options: { skipWhenBusy?: boolean } = {},
  ): Promise<TriggerRunRow> {
    const existing = await this.#runByKey(trigger.id, runKey);
    if (existing !== undefined) {
      return existing.status === "pending"
        ? this.#deliver(trigger, existing)
        : existing;
    }
    if (options.skipWhenBusy === true && (await this.#busy(trigger))) {
      return this.#record(trigger, {
        runKey,
        event,
        status: "skipped",
        messages: [],
        newState: null,
        error: null,
        log: [],
        finishedAt: new Date(),
      });
    }
    let computed: Computed;
    try {
      computed = await this.#compute(trigger, event, {
        handler: trigger.handler,
      });
    } catch (error) {
      this.deps.logger.error(
        { err: error, triggerId: trigger.id },
        "A trigger run failed in the server",
      );
      computed = {
        messages: [],
        newState: undefined,
        error: "The server could not run the trigger. Try again later.",
        log: [],
      };
    }
    if (computed.error !== null) {
      const run = await this.#record(trigger, {
        runKey,
        event,
        status: "failed",
        messages: [],
        newState: null,
        error: computed.error,
        log: computed.log,
        finishedAt: new Date(),
      });
      await this.#reportFailure(trigger, run);
      return run;
    }
    let run: TriggerRunRow;
    try {
      run = await this.#record(trigger, {
        runKey,
        event,
        status: "pending",
        messages: computed.messages,
        newState:
          computed.newState === undefined
            ? null
            : { value: computed.newState.value },
        error: null,
        log: computed.log,
        finishedAt: null,
      });
    } catch (error) {
      this.deps.logger.error(
        { err: error, triggerId: trigger.id },
        "A trigger run could not be stored",
      );
      const failed = await this.#record(trigger, {
        runKey,
        event,
        status: "failed",
        messages: [],
        newState: null,
        error:
          "The run could not be stored, for example because its messages or log are too large.",
        log: [],
        finishedAt: new Date(),
      });
      await this.#reportFailure(trigger, failed);
      return failed;
    }
    return this.#deliver(trigger, run);
  }

  async dryRun(
    trigger: Trigger,
    options: { handler?: string | undefined } = {},
    now = new Date(),
  ): Promise<TriggerTestDto> {
    const event: HandlerEvent = {
      type: "schedule",
      time: now.toISOString(),
      scheduledFor: now.toISOString(),
    };
    const computed = await this.#compute(trigger, event, {
      handler: options.handler ?? trigger.handler,
    });
    return {
      messages: computed.messages,
      newState: redactJson(computed.newState?.value ?? null, (text) =>
        this.redact(text),
      ),
      error: computed.error,
      log: computed.log,
    };
  }

  redact(text: string): string {
    return this.deps.secrets.redactor.redact(text);
  }

  async #compute(
    trigger: Trigger,
    event: HandlerEvent,
    options: { handler: string | null },
  ): Promise<{
    messages: TriggerMessage[];
    newState: { value: unknown } | undefined;
    error: string | null;
    log: TriggerLogEntry[];
  }> {
    const slugs = trigger.targets.map((agent) => agent.slug);
    if (options.handler === null) {
      const log: TriggerLogEntry[] = [];
      const messages = this.#dropArchived(
        trigger,
        slugs.map((to) => ({ to, text: trigger.message ?? "" })),
        log,
      );
      return { messages, newState: undefined, error: null, log };
    }
    const secrets = await this.deps.secrets.resolveForTrigger(trigger.id);
    const outcome = await runHandler(
      options.handler,
      event,
      { name: trigger.name, targets: slugs, state: trigger.state, secrets },
      {
        allowedHosts: trigger.allowedHosts,
        redact: (text) => this.redact(text),
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
    );
    const log = outcome.log;
    if (outcome.type === "error") {
      return {
        messages: [],
        newState: undefined,
        error: outcome.message,
        log,
      };
    }
    const messages: TriggerMessage[] = [];
    for (const message of outcome.messages) {
      if (message.to === undefined) {
        messages.push(...slugs.map((to) => ({ to, text: message.text })));
      } else if (slugs.includes(message.to)) {
        messages.push({ to: message.to, text: message.text });
      } else {
        return {
          messages: [],
          newState: undefined,
          error: this.redact(
            `The handler sent a message to "${message.to.slice(0, 200)}", which is not a target of this trigger. Targets: ${slugs.join(", ")}.`,
          ),
          log,
        };
      }
    }
    const redacted = messages.map((message) => ({
      to: message.to,
      text: this.redact(message.text),
    }));
    return {
      messages: this.#dropArchived(trigger, redacted, log),
      newState: outcome.state,
      error: null,
      log,
    };
  }

  #dropArchived(
    trigger: Trigger,
    messages: TriggerMessage[],
    log: TriggerLogEntry[],
  ): TriggerMessage[] {
    const archived = new Set(
      trigger.targets
        .filter((agent) => agent.archivedAt !== null)
        .map((agent) => agent.slug),
    );
    return messages.filter((message) => {
      if (!archived.has(message.to)) return true;
      log.push({ type: "dropped", to: message.to, reason: "archived" });
      return false;
    });
  }

  async #busy(trigger: Trigger): Promise<boolean> {
    for (const agent of trigger.targets) {
      if (agent.archivedAt !== null) continue;
      const queued = await this.deps.desks.queued(agent.id);
      if (
        queued.isOk() &&
        queued.value.some(
          (item) =>
            item.data?.from.type === "trigger" &&
            item.data.from.triggerId === trigger.id,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  async #deliver(trigger: Trigger, run: TriggerRunRow): Promise<TriggerRunRow> {
    const log = [...run.log];
    for (const [index, message] of run.messages.entries()) {
      const agent = trigger.targets.find(
        (target) => target.slug === message.to,
      );
      if (agent === undefined) {
        log.push({ type: "dropped", to: message.to, reason: "not a target" });
        continue;
      }
      const sent = await this.deps.desks.send(agent.id, {
        content: `${TRIGGER_SENDER_PREFIX(trigger.name)}\n\n${message.text}`,
        requestId: `trigger:${run.id}:${String(index)}`,
        from: { type: "trigger", triggerId: trigger.id, name: trigger.name },
      });
      if (sent.isErr()) {
        if (sent.error.type === "AGENT_ARCHIVED") {
          log.push({ type: "dropped", to: message.to, reason: "archived" });
          continue;
        }
        if (sent.error.type === "AGENT_NOT_FOUND") {
          log.push({ type: "dropped", to: message.to, reason: "not found" });
          continue;
        }
        this.deps.logger.warn(
          { triggerId: trigger.id, runId: run.id, error: sent.error },
          "Could not deliver a trigger message; the next tick tries again",
        );
        return run;
      }
    }
    const status: TriggerRunStatus =
      run.messages.length === 0 ? "empty" : "delivered";
    const finishedAt = new Date();
    const newState = run.newState as { value: unknown } | null;
    await this.deps.database
      .update(triggerTable)
      .set({
        ...(newState === null ? {} : { state: newState.value }),
        failing: false,
        lastRunAt: finishedAt,
        lastRunStatus: status,
      })
      .where(eq(triggerTable.id, trigger.id));
    const [updated] = await this.deps.database
      .update(triggerRunTable)
      .set({ status, log, finishedAt })
      .where(eq(triggerRunTable.id, run.id))
      .returning();
    return updated ?? run;
  }

  async #reportFailure(trigger: Trigger, run: TriggerRunRow): Promise<void> {
    const [claimed] = await this.deps.database
      .update(triggerTable)
      .set({ failing: true })
      .where(
        and(eq(triggerTable.id, trigger.id), eq(triggerTable.failing, false)),
      )
      .returning({ id: triggerTable.id });
    if (claimed === undefined) return;
    const text = [
      `The handler of trigger ${trigger.name} failed: ${run.error ?? ""}`,
      `Run ID: ${run.id}. Later failures in a row are not reported. Read the run with get_trigger_run, try a fix with test_trigger and save it with update_trigger.${trigger.schedule.type === "once" ? " A one-off trigger runs again when you resume it with update_trigger (paused: false)." : ""}`,
    ].join("\n");
    for (const agent of trigger.targets) {
      if (agent.archivedAt !== null) continue;
      const sent = await this.deps.desks.send(agent.id, {
        content: `${TRIGGER_SENDER_PREFIX(trigger.name)}\n\n${text}`,
        requestId: `trigger:${run.id}:failure`,
        from: { type: "trigger", triggerId: trigger.id, name: trigger.name },
      });
      if (sent.isErr()) {
        this.deps.logger.warn(
          { triggerId: trigger.id, error: sent.error },
          "Could not report a trigger failure",
        );
      }
    }
  }

  async #record(
    trigger: Trigger,
    values: Omit<typeof triggerRunTable.$inferInsert, "id" | "triggerId">,
  ): Promise<TriggerRunRow> {
    const id = randomUUID();
    const inserted = await this.deps.database
      .insert(triggerRunTable)
      .values({ id, triggerId: trigger.id, ...values })
      .onConflictDoNothing()
      .returning();
    const run =
      inserted[0] ?? (await this.#runByKey(trigger.id, values.runKey));
    if (run === undefined) throw new Error("The trigger run is missing");
    if (inserted[0] !== undefined && run.status !== "pending") {
      await this.deps.database
        .update(triggerTable)
        .set({ lastRunAt: new Date(), lastRunStatus: run.status })
        .where(eq(triggerTable.id, trigger.id));
    }
    return run;
  }

  async #runByKey(
    triggerId: string,
    runKey: string,
  ): Promise<TriggerRunRow | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(triggerRunTable)
      .where(
        and(
          eq(triggerRunTable.triggerId, triggerId),
          eq(triggerRunTable.runKey, runKey),
        ),
      );
    return row;
  }

  async #check(
    input: TriggerInput,
    now: Date,
    scheduleChanged: boolean,
    options: { targetsChanged?: boolean } = { targetsChanged: true },
  ): Promise<
    Result<
      { nextRunAt: Date | null; hosts: string[]; secretIds: string[] },
      TriggerError
    >
  > {
    const hasMessage = input.message !== null && input.message.trim() !== "";
    const hasHandler = input.handler !== null && input.handler.trim() !== "";
    if (hasMessage === hasHandler) return err({ type: "MESSAGE_OR_HANDLER" });
    if (hasHandler && input.handler !== null) {
      const problem = await checkHandler(input.handler);
      if (problem !== undefined) {
        return err({ type: "INVALID_HANDLER", data: { message: problem } });
      }
    }
    const schedule = checkSchedule(input.schedule);
    if (schedule.type === "INVALID_TIME_ZONE") return err(schedule);
    if (schedule.type === "INVALID_SCHEDULE") {
      return err({
        type: "INVALID_SCHEDULE",
        data: { message: schedule.message },
      });
    }
    const nextRunAt = nextRunAfter(input.schedule, now);
    if (scheduleChanged && nextRunAt === null) {
      return err({ type: "RUN_AT_IN_PAST" });
    }
    if (options.targetsChanged !== false) {
      const ids = unique(input.targetIds);
      if (ids.length === 0) return err({ type: "AGENT_NOT_FOUND" });
      const agents = await this.deps.database
        .select()
        .from(agentTable)
        .where(inArray(agentTable.id, ids));
      if (agents.length !== ids.length) return err({ type: "AGENT_NOT_FOUND" });
      if (agents.some((agent) => agent.archivedAt !== null)) {
        return err({ type: "AGENT_ARCHIVED" });
      }
    }
    const hosts: string[] = [];
    for (const host of unique(input.allowedHosts)) {
      const checkedHost = checkHost(host);
      if (checkedHost === undefined) {
        return err({ type: "INVALID_HOST", data: { host } });
      }
      hosts.push(checkedHost);
    }
    const keys = unique(input.secretKeys);
    const secrets =
      keys.length === 0
        ? []
        : await this.deps.database
            .select({ id: secretTable.id, key: secretTable.key })
            .from(secretTable)
            .where(inArray(secretTable.key, keys));
    const missing = keys.find(
      (key) => !secrets.some((secret) => secret.key === key),
    );
    if (missing !== undefined) {
      return err({ type: "SECRET_NOT_FOUND", data: { key: missing } });
    }
    return ok({
      nextRunAt,
      hosts: unique(hosts),
      secretIds: secrets.map((secret) => secret.id),
    });
  }

  async #one(
    row: TriggerRow | undefined,
  ): Promise<Result<Trigger, TriggerError>> {
    if (row === undefined) return err({ type: "TRIGGER_NOT_FOUND" });
    const [trigger] = await this.#withDetails([row]);
    return trigger === undefined
      ? err({ type: "TRIGGER_NOT_FOUND" })
      : ok(trigger);
  }

  async #withDetails(rows: TriggerRow[]): Promise<Trigger[]> {
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return [];
    const targets = await this.deps.database
      .select({ triggerId: triggerTargetTable.triggerId, agent: agentTable })
      .from(triggerTargetTable)
      .innerJoin(agentTable, eq(agentTable.id, triggerTargetTable.agentId))
      .where(inArray(triggerTargetTable.triggerId, ids))
      .orderBy(asc(agentTable.slug));
    const grants = await this.deps.secrets.triggerGrants(ids);
    return rows.map((row) => ({
      ...row,
      targets: targets
        .filter((target) => target.triggerId === row.id)
        .map((target) => target.agent),
      secretKeys: grants.get(row.id) ?? [],
    }));
  }
}

export function toTriggerDto(
  trigger: Trigger,
  redact: (text: string) => string,
): TriggerDto {
  return {
    id: trigger.id,
    name: trigger.name,
    kind: trigger.kind,
    schedule: trigger.schedule,
    targets: trigger.targets.map((agent) => ({
      agentId: agent.id,
      slug: agent.slug,
      name: agent.name,
      archived: agent.archivedAt !== null,
    })),
    message: trigger.message,
    handler: trigger.handler,
    allowedHosts: trigger.allowedHosts,
    secretKeys: trigger.secretKeys,
    state: redactJson(trigger.state, redact),
    paused: trigger.pausedAt !== null,
    failing: trigger.failing,
    nextRunAt: trigger.nextRunAt,
    lastRunAt: trigger.lastRunAt,
    lastRunStatus: trigger.lastRunStatus,
    createdBy: trigger.createdBy,
    createdAt: trigger.createdAt,
  };
}

export function toTriggerRunDto(
  run: TriggerRunRow,
  redact: (text: string) => string,
): TriggerRunDto {
  const newState = run.newState as { value: unknown } | null;
  return {
    id: run.id,
    status: run.status,
    event: run.event,
    messages: run.messages,
    newState: redactJson(newState?.value ?? null, redact),
    error: run.error,
    log: run.log,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

export function triggerSummary(trigger: Trigger) {
  return {
    id: trigger.id,
    name: trigger.name,
    rule: describeSchedule(trigger.schedule),
    targets: trigger.targets.map((agent) => agent.slug),
    kind: trigger.handler === null ? "message" : "handler",
    paused: trigger.pausedAt !== null,
    failing: trigger.failing,
    nextRunAt: trigger.nextRunAt?.toISOString() ?? null,
    lastRunAt: trigger.lastRunAt?.toISOString() ?? null,
    lastRunStatus: trigger.lastRunStatus,
    allowedHosts: trigger.allowedHosts,
    secrets: trigger.secretKeys,
  };
}

function redactJson(value: unknown, redact: (text: string) => string): unknown {
  if (value === null || value === undefined) return null;
  const text = redact(JSON.stringify(value));
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function uniqueViolation(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const { code, constraint } = cause as { code?: string; constraint?: string };
  return code === "23505" ? constraint : undefined;
}

type Transaction = Parameters<
  Parameters<Cradle["database"]["transaction"]>[0]
>[0];

async function setTargets(
  tx: Transaction,
  triggerId: string,
  agentIds: string[],
): Promise<void> {
  await tx
    .delete(triggerTargetTable)
    .where(eq(triggerTargetTable.triggerId, triggerId));
  await tx
    .insert(triggerTargetTable)
    .values(unique(agentIds).map((agentId) => ({ triggerId, agentId })));
}

async function setGrants(
  tx: Transaction,
  triggerId: string,
  secretIds: string[],
): Promise<void> {
  await tx
    .delete(secretTriggerTable)
    .where(eq(secretTriggerTable.triggerId, triggerId));
  if (secretIds.length === 0) return;
  await tx
    .insert(secretTriggerTable)
    .values(unique(secretIds).map((secretId) => ({ secretId, triggerId })));
}

type Computed = {
  messages: TriggerMessage[];
  newState: { value: unknown } | undefined;
  error: string | null;
  log: TriggerLogEntry[];
};
