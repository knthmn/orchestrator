import {
  index,
  integer,
  jsonb,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { CiRun } from "@/server/integrations/ci";

import { agentTable } from "./agent.schema";
import { integrationTable } from "./integration.schema";

export const ciWatchTable = snakeCase.table(
  "ci_watch",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    objectRef: text().notNull(),
    sha: text(),
    head: text(),
    dueAt: timestamp(),
    checks: integer().notNull().default(0),
    leaseUntil: timestamp(),
    version: integer().notNull().default(0),
    updatedAt: timestamp().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.objectRef] }),
    index("ci_watch_due_index").on(table.dueAt),
  ],
);

export const ciSummaryTable = snakeCase.table(
  "ci_summary",
  {
    id: uuid().primaryKey().defaultRandom(),
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    objectRef: text().notNull(),
    sha: text().notNull(),
    fingerprint: text().notNull(),
    agentId: uuid().references(() => agentTable.id, { onDelete: "set null" }),
    status: text({
      enum: ["sending", "sent", "limited", "undelivered"],
    }).notNull(),
    runs: jsonb().$type<CiRun[]>().notNull(),
    text: text().notNull(),
    createdAt: timestamp().notNull(),
  },
  (table) => [
    uniqueIndex("ci_summary_fingerprint_index").on(
      table.integrationId,
      table.objectRef,
      table.sha,
      table.fingerprint,
    ),
    index("ci_summary_wake_index").on(
      table.integrationId,
      table.objectRef,
      table.sha,
      table.createdAt,
    ),
  ],
);
