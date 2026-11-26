import { and, eq, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  formatMessageId,
  type MessageId,
  QuotedMessage,
} from "@/definitions/desk.defn";
import { PEOPLE_MESSAGE_PREVIEW_LENGTH } from "@/definitions/peopleMessage.defn";
import type { Cradle } from "@/server/cradle";
import {
  agentReadTable,
  peopleMessageTable,
} from "@/server/database/message.schema";

type Deps = Pick<Cradle, "database" | "desks">;

export type PeopleMessageRow = Omit<
  typeof peopleMessageTable.$inferSelect,
  "quotes"
> & { quotes: QuotedMessage[] };

export type PeopleMessageError = {
  type: "QUOTE_NOT_READABLE";
  ids: MessageId[];
};

export type LatestPeopleMessage = { agentId: string; text: string; at: Date };

export class PeopleMessageService {
  constructor(private readonly deps: Deps) {}

  async post(
    agentId: string,
    message: { text: string; quotes: number[]; requestId: string },
  ): Promise<Result<PeopleMessageRow, PeopleMessageError>> {
    const quotes = [...new Set(message.quotes)];
    const unreadable = await this.deps.desks.unreadableQuotes(agentId, quotes);
    if (unreadable.length > 0) {
      return err({
        type: "QUOTE_NOT_READABLE",
        ids: unreadable.map(formatMessageId),
      });
    }
    const snapshot = await this.deps.desks.quotesFor(quotes);
    const [inserted] = await this.deps.database
      .insert(peopleMessageTable)
      .values({
        agentId,
        text: message.text,
        quotes: JSON.stringify(snapshot),
        requestId: message.requestId,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted !== undefined) return ok(withQuotes(inserted));
    const [existing] = await this.deps.database
      .select()
      .from(peopleMessageTable)
      .where(
        and(
          eq(peopleMessageTable.agentId, agentId),
          eq(peopleMessageTable.requestId, message.requestId),
        ),
      );
    if (existing === undefined) throw new Error("The message was not stored");
    return ok(withQuotes(existing));
  }

  async latest(): Promise<LatestPeopleMessage[]> {
    const result = await this.deps.database.execute<{
      agent_id: string;
      head: Buffer;
      sent_at: string;
    }>(sql`
      SELECT a.id AS agent_id, m.head,
        to_char(m.sent_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sent_at
      FROM agent a
      CROSS JOIN LATERAL (
        SELECT substring(pm.text FROM 1 FOR ${PREVIEW_BYTES}) AS head, pm.sent_at
        FROM people_message pm
        WHERE pm.agent_id = a.id
        ORDER BY pm.sent_at DESC
        LIMIT 1
      ) m
      WHERE a.archived_at IS NULL
    `);
    return result.rows.map((row) => ({
      agentId: row.agent_id,
      text: preview(Buffer.from(row.head).toString("utf8")),
      at: new Date(row.sent_at),
    }));
  }

  async readTimes(userId: string): Promise<Map<string, Date>> {
    const rows = await this.deps.database
      .select()
      .from(agentReadTable)
      .where(eq(agentReadTable.userId, userId));
    return new Map(rows.map((row) => [row.agentId, row.readAt]));
  }

  async markRead(userId: string, agentId: string): Promise<void> {
    await this.deps.database
      .insert(agentReadTable)
      .values({ userId, agentId, readAt: sql`now()` })
      .onConflictDoUpdate({
        target: [agentReadTable.userId, agentReadTable.agentId],
        set: { readAt: sql`greatest(${agentReadTable.readAt}, now())` },
      });
  }
}

const PREVIEW_BYTES = PEOPLE_MESSAGE_PREVIEW_LENGTH * 4;

function preview(text: string): string {
  const segments = new Intl.Segmenter("en", { granularity: "grapheme" });
  return Array.from(segments.segment(text.replace(/\uFFFD+$/u, "")))
    .slice(0, PEOPLE_MESSAGE_PREVIEW_LENGTH)
    .map((part) => part.segment)
    .join("");
}

export function parseQuotes(stored: string): QuotedMessage[] {
  try {
    return QuotedMessage.array().catch([]).parse(JSON.parse(stored));
  } catch {
    return [];
  }
}

function withQuotes(
  row: typeof peopleMessageTable.$inferSelect,
): PeopleMessageRow {
  return { ...row, quotes: parseQuotes(row.quotes) };
}
