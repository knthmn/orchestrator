import {
  bigint,
  index,
  integer,
  primaryKey,
  smallint,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";
import { deskMessageTable } from "./message.schema";

export const attachmentTable = snakeCase.table(
  "attachment",
  {
    id: uuid().primaryKey(),
    uploadedByUserId: text().references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdByAgentId: uuid().references(() => agentTable.id, {
      onDelete: "set null",
    }),
    name: text().notNull(),
    mimeType: text().notNull(),
    size: integer().notNull(),
    sha256: text().notNull(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    index("attachment_created_at_index").on(table.createdAt),
    index("attachment_created_by_agent_index").on(
      table.createdByAgentId,
      table.createdAt,
    ),
  ],
);

export const deskMessageAttachmentTable = snakeCase.table(
  "desk_message_attachment",
  {
    messageId: bigint({ mode: "number" })
      .notNull()
      .references(() => deskMessageTable.id, { onDelete: "cascade" }),
    attachmentId: uuid()
      .notNull()
      .references(() => attachmentTable.id, { onDelete: "cascade" }),
    position: smallint().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.attachmentId] }),
    index("desk_message_attachment_attachment_index").on(table.attachmentId),
  ],
);
