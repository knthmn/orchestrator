import {
  bigint,
  index,
  jsonb,
  snakeCase,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import type { DeskMessageSender } from "@/definitions/desk.defn";

import { agentTable } from "./agent.schema";
import { utf8 } from "./utf8";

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

export const agentAttentionTable = snakeCase.table("agent_attention", {
  agentId: uuid()
    .primaryKey()
    .references(() => agentTable.id, { onDelete: "cascade" }),
  reason: utf8().notNull(),
  since: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});
