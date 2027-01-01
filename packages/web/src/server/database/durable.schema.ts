import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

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
    index("durable_task_active_generation_index")
      .on(table.sessionKey, table.conversationId)
      .where(
        sql`${table.kind} = '"pi.generation"' and ${table.status} <> 'terminal'`,
      ),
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
    answerId: recordId().generatedAlwaysAs(sql`
      case when status = 'done' then
        (replace(record, '\\u', '\\u005cu')::jsonb->>'answer')::bigint
      end
    `),
    record: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionKey, table.id] }),
    index("durable_submission_done_answer_index")
      .on(table.sessionKey, table.conversationId, table.id, table.answerId)
      .where(sql`${table.status} = 'done'`),
    index("durable_submission_placed_index")
      .on(table.sessionKey, table.conversationId)
      .where(sql`${table.status} = 'placed'`),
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
