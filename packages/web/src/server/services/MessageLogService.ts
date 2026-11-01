import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { type SQL, sql } from "drizzle-orm";

import { DESK_MESSAGE_KIND, DeskMessageSender } from "@/definitions/desk.defn";
import type {
  MessageLogDto,
  MessageLogEntryDto,
  MessageParty,
} from "@/definitions/messageLog.defn";
import type { Cradle } from "@/server/cradle";

type Deps = Pick<Cradle, "database">;

type Row = {
  agent_id: string;
  agent_name: string;
  session_key: number;
  entry_id: string | number;
  kind: string;
  time: Date | string;
  sender: unknown;
  previous_sender: unknown;
  message: unknown;
};

export class MessageLogService {
  constructor(private readonly deps: Deps) {}

  async list(query: {
    agentId?: string | undefined;
    before?: string | undefined;
    limit: number;
  }): Promise<MessageLogDto> {
    const cursor = parseCursor(query.before);
    const root = ROOT_CONVERSATION_ID as number;
    const result = await this.deps.database.execute<Row>(sql`
      WITH entries AS (
        SELECT a.id AS agent_id, a.name AS agent_name, e.session_key, e.id AS entry_id,
          ${parsed(sql`e.record`)} AS r
        FROM durable_entry e
        JOIN durable_session s ON s.key = e.session_key
        JOIN agent a ON a.desk_session_id = s.id
        WHERE e.conversation_id = ${root}
          AND (e.record LIKE ${`%"kind":"${DESK_MESSAGE_KIND}"%`} OR e.record LIKE '%"kind":"pi.assistant"%')
          ${query.agentId === undefined ? sql`` : sql`AND a.id = ${query.agentId}`}
      ),
      messages AS (
        SELECT agent_id, agent_name, session_key, entry_id, r->>'kind' AS kind,
          CASE WHEN r->>'kind' = ${DESK_MESSAGE_KIND}
            THEN (r->'data'->>'sentAt')::timestamptz
            ELSE to_timestamp((r->'model'->0->>'timestamp')::double precision / 1000)
          END AS time,
          r->'data'->'from' AS sender,
          r->'model'->0 AS message
        FROM entries
        WHERE r->>'kind' = ${DESK_MESSAGE_KIND}
          OR (r->>'kind' = 'pi.assistant'
            AND r->'model'->0->>'stopReason' = 'stop'
            AND jsonb_path_exists(r->'model'->0, '$.content[*] ? (@.type == "text")'))
      ),
      page AS (
        SELECT * FROM messages m
        ${
          cursor === undefined
            ? sql``
            : sql`WHERE (m.time, m.session_key, m.entry_id) < (${cursor.time}::timestamptz, ${cursor.sessionKey}, ${cursor.entryId})`
        }
        ORDER BY m.time DESC, m.session_key DESC, m.entry_id DESC
        LIMIT ${query.limit + 1}
      )
      SELECT m.*, previous.sender AS previous_sender
      FROM page m
      LEFT JOIN LATERAL (
        SELECT ${parsed(sql`p.record`)}->'data'->'from' AS sender
        FROM durable_entry p
        WHERE m.kind = 'pi.assistant'
          AND p.session_key = m.session_key
          AND p.conversation_id = ${root}
          AND p.id < m.entry_id
          AND p.record LIKE ${`%"kind":"${DESK_MESSAGE_KIND}"%`}
        ORDER BY p.id DESC
        LIMIT 1
      ) previous ON true
      ORDER BY m.time DESC, m.session_key DESC, m.entry_id DESC
    `);
    const rows = result.rows.slice(0, query.limit);
    const entries = rows.flatMap((row) => {
      const entry = toEntry(row);
      return entry === undefined ? [] : [entry];
    });
    const last = rows.at(-1);
    return {
      entries,
      next:
        result.rows.length > query.limit && last !== undefined
          ? cursorOf(last)
          : null,
    };
  }
}

function parsed(record: SQL) {
  return sql`regexp_replace(${record}, ${NUL_ESCAPE}, '\\1', 'g')::jsonb`;
}

const NUL_ESCAPE = String.raw`(?<!\\)((?:\\\\)*)\\u0000`;

function toEntry(row: Row): MessageLogEntryDto | undefined {
  const agent: MessageParty = {
    type: "agent",
    id: row.agent_id,
    name: row.agent_name,
  };
  const text = messageText(row.message);
  const time = new Date(row.time);
  const id = cursorOf(row);
  if (row.kind === DESK_MESSAGE_KIND) {
    const sender = party(row.sender);
    if (sender === undefined) return undefined;
    return { id, time, from: sender, to: agent, agentId: row.agent_id, text };
  }
  const recipient = party(row.previous_sender) ?? {
    type: "user",
    id: "",
    name: "",
  };
  return { id, time, from: agent, to: recipient, agentId: row.agent_id, text };
}

function party(value: unknown): MessageParty | undefined {
  const sender = DeskMessageSender.safeParse(value);
  if (!sender.success) return undefined;
  return sender.data.type === "user"
    ? { type: "user", id: sender.data.userId, name: sender.data.name }
    : { type: "trigger", id: sender.data.triggerId, name: sender.data.name };
}

function messageText(message: unknown): string {
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block: { type?: unknown; text?: unknown }) =>
      block.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [],
    )
    .join("");
}

function cursorOf(row: Row): string {
  return [
    new Date(row.time).toISOString(),
    String(row.session_key),
    String(row.entry_id),
  ].join("|");
}

function parseCursor(
  value: string | undefined,
): { time: string; sessionKey: number; entryId: number } | undefined {
  if (value === undefined) return undefined;
  const [time, sessionKey, entryId] = value.split("|");
  if (time === undefined || sessionKey === undefined || entryId === undefined) {
    return undefined;
  }
  const key = Number(sessionKey);
  const id = Number(entryId);
  if (
    Number.isNaN(Date.parse(time)) ||
    new Date(time).toISOString() !== time ||
    !Number.isSafeInteger(key) ||
    !Number.isSafeInteger(id)
  ) {
    return undefined;
  }
  return { time, sessionKey: key, entryId: id };
}
