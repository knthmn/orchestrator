import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  bytea,
  index,
  integer,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export type EntryTextType = "user" | "assistant" | "tool_call" | "tool_output";

const recordId = () => bigint({ mode: "number" });
const seq = () => bigint({ mode: "number" });

export const durableSessionTable = snakeCase.table("durable_session", {
  key: integer().primaryKey().generatedAlwaysAsIdentity(),
  id: text().notNull().unique(),
  epoch: integer().notNull(),
  nextId: recordId().notNull(),
  nextSeq: seq().notNull(),
  lastCommit: uuid(),
  createdAt: timestamp().notNull().defaultNow(),
});

const sessionKey = () =>
  integer()
    .notNull()
    .references(() => durableSessionTable.key);

export const durableRecordIdTable = snakeCase.table(
  "durable_record_id",
  {
    sessionKey: sessionKey(),
    id: recordId().notNull(),
    recordType: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.sessionKey, table.id] })],
);

export const durableConversationTable = snakeCase.table(
  "durable_conversation",
  {
    sessionKey: sessionKey(),
    id: recordId().notNull(),
    ownerConversationId: recordId(),
    ownerTaskId: recordId(),
    record: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.id] }),
    index().on(table.sessionKey, table.ownerConversationId, table.id),
    index().on(table.sessionKey, table.ownerTaskId, table.id),
  ],
);

export const durableEntryTable = snakeCase.table(
  "durable_entry",
  {
    sessionKey: sessionKey(),
    id: recordId().notNull(),
    conversationId: recordId().notNull(),
    head: recordId(),
    commitSeq: seq().notNull(),
    kind: text().notNull(),
    at: timestamp({ withTimezone: true }),
    record: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.id] }),
    index("durable_entry_commit_index").on(
      table.sessionKey,
      table.commitSeq,
      table.id,
    ),
    index().on(table.sessionKey, table.conversationId, table.id.desc()),
    index("durable_entry_head_index")
      .on(table.sessionKey, table.conversationId, table.id.desc())
      .where(sql`${table.head} IS NOT NULL`),
  ],
);

export const durableEntryTextTable = snakeCase.table(
  "durable_entry_text",
  {
    sessionKey: sessionKey(),
    conversationId: recordId().notNull(),
    entryId: recordId().notNull(),
    position: integer().notNull(),
    type: text().$type<EntryTextType>().notNull(),
    tool: text(),
    path: text(),
    at: timestamp({ withTimezone: true }),
    text: text().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.sessionKey,
        table.conversationId,
        table.entryId,
        table.position,
      ],
    }),
  ],
);

export const durableImageTable = snakeCase.table(
  "durable_image",
  {
    sessionKey: sessionKey(),
    hash: bytea().notNull(),
    bytes: bytea().notNull(),
  },
  (table) => [primaryKey({ columns: [table.sessionKey, table.hash] })],
);

export const durableEntryImageTable = snakeCase.table(
  "durable_entry_image",
  {
    sessionKey: sessionKey(),
    entryId: recordId().notNull(),
    path: text().notNull(),
    hash: bytea().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.entryId, table.path] }),
  ],
);

export const durableTaskTable = snakeCase.table(
  "durable_task",
  {
    sessionKey: sessionKey(),
    id: recordId().notNull(),
    conversationId: recordId().notNull(),
    kind: text().notNull(),
    status: text().notNull(),
    abortRequested: boolean().notNull(),
    background: boolean().notNull(),
    record: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.id] }),
    index().on(table.sessionKey, table.status, table.id),
    index().on(table.sessionKey, table.conversationId, table.id),
    index().on(table.sessionKey, table.kind, table.id),
    index().on(table.sessionKey, table.abortRequested, table.id),
    index().on(table.sessionKey, table.background, table.id),
  ],
);

export const durableSubmissionTable = snakeCase.table(
  "durable_submission",
  {
    sessionKey: sessionKey(),
    id: recordId().notNull(),
    conversationId: recordId().notNull(),
    requestId: text(),
    status: text().notNull(),
    record: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.id] }),
    index().on(table.sessionKey, table.conversationId, table.requestId),
    index().on(table.sessionKey, table.conversationId, table.id),
    index().on(table.sessionKey, table.status, table.id),
  ],
);

export const durableDocumentTable = snakeCase.table(
  "durable_document",
  {
    sessionKey: sessionKey(),
    id: recordId().notNull(),
    kind: text().notNull(),
    family: boolean().notNull(),
    keyValue: text().notNull(),
    scopeKind: text().notNull(),
    ownerId: recordId().notNull(),
    createdSeq: seq().notNull(),
    retiredSeq: seq(),
    record: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.id] }),
    index("durable_document_address_index").on(
      table.sessionKey,
      table.kind,
      table.scopeKind,
      table.ownerId,
      table.family,
      table.keyValue,
      table.createdSeq.desc(),
      table.retiredSeq,
    ),
    index().on(table.sessionKey, table.scopeKind, table.ownerId, table.id),
    index().on(
      table.sessionKey,
      table.scopeKind,
      table.ownerId,
      table.kind,
      table.id,
    ),
  ],
);

export const durableDocumentRevisionTable = snakeCase.table(
  "durable_document_revision",
  {
    sessionKey: sessionKey(),
    documentId: recordId().notNull(),
    seq: seq().notNull(),
    kind: text().notNull(),
    version: integer().notNull(),
    content: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.documentId, table.seq] }),
    index().on(
      table.sessionKey,
      table.documentId,
      table.kind,
      table.seq.desc(),
    ),
  ],
);
