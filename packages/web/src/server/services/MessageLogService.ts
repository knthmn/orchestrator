import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { type SQL, sql } from "drizzle-orm";

import {
  DESK_MESSAGE_KIND,
  DeskMessageData,
  DeskMessageSender,
  messageBody,
  QuotedMessage,
} from "@/definitions/desk.defn";
import type {
  MessageLogDto,
  MessageLogEntryDto,
  MessageLogQuoteDto,
  MessageParty,
} from "@/definitions/messageLog.defn";
import type { Cradle } from "@/server/cradle";
import { parseQuotes } from "@/server/services/PeopleMessageService";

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
  data: unknown;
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
    const deskMessage = `%"kind":"${DESK_MESSAGE_KIND}"%`;
    const agentId = query.agentId;
    const after =
      cursor === undefined
        ? sql``
        : sql`AND (m.time, m.session_key, m.entry_id) < (${cursor.time}::timestamptz, ${cursor.sessionKey}, ${cursor.entryId})`;
    const order = sql`ORDER BY m.time DESC, m.session_key DESC, m.entry_id DESC`;
    const previous = sql`
      LEFT JOIN LATERAL (
        SELECT ${parsed(sql`p.record`)}->'data'->'from' AS sender
        FROM durable_entry p
        WHERE m.kind = 'pi.assistant'
          AND p.session_key = m.session_key
          AND p.conversation_id = ${root}
          AND p.id < m.entry_id
          AND p.record LIKE ${deskMessage}
        ORDER BY p.id DESC
        LIMIT 1
      ) previous ON true`;
    const result = await this.deps.database.execute<Row>(sql`
      WITH entries AS (
        SELECT a.id AS agent_id, a.name AS agent_name, e.session_key, e.id AS entry_id,
          ${parsed(sql`e.record`)} AS r
        FROM durable_entry e
        JOIN durable_session s ON s.key = e.session_key
        JOIN agent a ON a.desk_session_id = s.id
        WHERE e.conversation_id = ${root}
          AND (e.record LIKE ${deskMessage} OR e.record LIKE '%"kind":"pi.assistant"%')
          ${
            agentId === undefined
              ? sql``
              : sql`AND (a.id = ${agentId} OR e.session_key IN (
                  SELECT d.session_key FROM durable_entry d
                  WHERE d.conversation_id = ${root}
                    AND d.record LIKE ${deskMessage}
                    AND d.record LIKE ${`%"agentId":"${agentId}"%`}
                ))`
          }
      ),
      messages AS (
        SELECT agent_id, agent_name, session_key, entry_id, r->>'kind' AS kind,
          CASE WHEN r->>'kind' = ${DESK_MESSAGE_KIND}
            THEN (r->'data'->>'sentAt')::timestamptz
            ELSE to_timestamp((r->'model'->0->>'timestamp')::double precision / 1000)
          END AS time,
          r->'data'->'from' AS sender,
          r->'data' AS data,
          r->'model'->0 AS message
        FROM entries
        WHERE r->>'kind' = ${DESK_MESSAGE_KIND}
          OR (r->>'kind' = 'pi.assistant'
            AND r->'model'->0->>'stopReason' = 'stop'
            AND jsonb_path_exists(r->'model'->0, '$.content[*] ? (@.type == "text")'))
        UNION ALL
        SELECT a.id, a.name, 0, pm.id, ${PEOPLE_KIND}, pm.sent_at, NULL, NULL,
          jsonb_build_object('base64', encode(pm.text, 'base64'), 'quotes', encode(pm.quotes, 'base64'))
        FROM people_message pm
        JOIN agent a ON a.id = pm.agent_id
        ${agentId === undefined ? sql`` : sql`WHERE pm.agent_id = ${agentId}`}
      ),
      ${
        agentId === undefined
          ? sql`
            page AS (
              SELECT * FROM messages m WHERE true ${after} ${order} LIMIT ${query.limit + 1}
            )
            SELECT m.*, previous.sender AS previous_sender
            FROM page m ${previous}
            ${order}`
          : sql`
            linked AS (
              SELECT m.*, previous.sender AS previous_sender
              FROM messages m ${previous}
            )
            SELECT m.* FROM linked m
            WHERE (m.agent_id = ${agentId}
              OR m.sender->>'agentId' = ${agentId}
              OR m.previous_sender->>'agentId' = ${agentId})
              ${after}
            ${order}
            LIMIT ${query.limit + 1}`
      }
    `);
    const rows = result.rows.slice(0, query.limit);
    const entries = rows.map(toEntry);
    const last = rows.at(-1);
    return {
      entries: entries.filter((entry) => entry !== undefined),
      next:
        result.rows.length > query.limit && last !== undefined
          ? cursorOf(last)
          : null,
    };
  }
}

const PEOPLE_KIND = "app.people-message";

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
  const time = new Date(row.time);
  const id = cursorOf(row);
  if (row.kind === DESK_MESSAGE_KIND) {
    const sender = party(row.sender);
    if (sender === undefined) return undefined;
    const data = DeskMessageData.safeParse(row.data).data;
    const quotes = (data?.quotes ?? []).flatMap(logQuote);
    return {
      id,
      ...(data?.id === undefined ? {} : { messageId: data.id }),
      time,
      from: sender,
      to: agent,
      agentId: row.agent_id,
      text: messageBody(messageText(row.message), data),
      ...(data?.attachments === undefined
        ? {}
        : { attachments: data.attachments }),
      quotes,
    };
  }
  if (row.kind === PEOPLE_KIND) {
    const encoded = (row.message as { base64?: unknown } | null)?.base64;
    return {
      id,
      time,
      from: agent,
      to: { type: "people", id: "", name: "" },
      agentId: row.agent_id,
      text: fromBase64(encoded),
      quotes: parseQuotes(
        fromBase64((row.message as { quotes?: unknown } | null)?.quotes),
      ).flatMap(logQuote),
    };
  }
  const text = messageText(row.message);
  const recipient = party(row.previous_sender) ?? {
    type: "user",
    id: "",
    name: "",
  };
  return {
    id,
    time,
    from: agent,
    to: recipient,
    agentId: row.agent_id,
    text,
    quotes: [],
  };
}

function party(value: unknown): MessageParty | undefined {
  const sender = DeskMessageSender.safeParse(value);
  if (!sender.success) return undefined;
  switch (sender.data.type) {
    case "user":
      return { type: "user", id: sender.data.userId, name: sender.data.name };
    case "agent":
      return {
        type: "agent",
        id: sender.data.agentId,
        name: sender.data.name,
        ...(sender.data.actingFor === undefined
          ? {}
          : { actingFor: sender.data.actingFor.name }),
      };
    case "trigger":
      return {
        type: "trigger",
        id: sender.data.triggerId,
        name: sender.data.name,
      };
    case "external": {
      const { human, externalUser, kind } = sender.data;
      return {
        type: "external",
        id: externalUser.id,
        name:
          human?.name ??
          externalUser.displayName ??
          externalUser.handle ??
          externalUser.id,
        integration: kind,
        known: human !== undefined,
      };
    }
  }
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

function logQuote(quote: QuotedMessage): MessageLogQuoteDto[] {
  const from = party(quote.from);
  return from === undefined
    ? []
    : [
        {
          id: quote.id,
          from,
          sentAt: new Date(quote.sentAt),
          text: quote.text,
          ...(quote.attachments === undefined
            ? {}
            : { attachments: quote.attachments }),
          ...(quote.quotedIn === undefined ? {} : { quotedIn: quote.quotedIn }),
        },
      ];
}

function fromBase64(value: unknown): string {
  return typeof value === "string"
    ? Buffer.from(value, "base64").toString("utf8")
    : "";
}
