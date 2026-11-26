import {
  bigint,
  customType,
  index,
  jsonb,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import type { DeskMessageSender } from "@/definitions/desk.defn";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";

const utf8 = customType<{ data: string; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value, "utf8"),
  fromDriver: (value) => value.toString("utf8"),
});

export const deskMessageTable = snakeCase.table(
  "desk_message",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    recipientAgentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
    senderAgentId: uuid().references(() => agentTable.id, {
      onDelete: "set null",
    }),
    sender: jsonb().$type<DeskMessageSender>().notNull(),
    text: utf8().notNull(),
    quoteIds: bigint({ mode: "number" }).array().notNull(),
    requestId: utf8().notNull(),
    sentAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    unique("desk_message_request_unique").on(
      table.recipientAgentId,
      table.requestId,
    ),
    index("desk_message_sender_agent_index").on(table.senderAgentId),
  ],
);

export const peopleMessageTable = snakeCase.table(
  "people_message",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
    text: utf8().notNull(),
    quotes: utf8().notNull(),
    requestId: utf8().notNull(),
    sentAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    unique("people_message_request_unique").on(table.agentId, table.requestId),
    index("people_message_agent_sent_index").on(
      table.agentId,
      table.sentAt.desc(),
    ),
  ],
);

export const agentReadTable = snakeCase.table(
  "agent_read",
  {
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
    readAt: timestamp().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.agentId] })],
);
