import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  jsonb,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { InboundDetails } from "@/definitions/integrationEvent.defn";
import type {
  TriggerCreator,
  TriggerKind,
  TriggerResponse,
  TriggerLogEntry,
  TriggerMessage,
  TriggerRunStatus,
  TriggerSchedule,
} from "@/definitions/trigger.defn";

import { agentTable } from "./agent.schema";
import { integrationTable } from "./integration.schema";

export const triggerTable = snakeCase.table(
  "trigger",
  {
    id: uuid().primaryKey(),
    ownerAgentId: uuid().references(() => agentTable.id, {
      onDelete: "cascade",
    }),
    name: text().notNull(),
    kind: text().$type<TriggerKind>().notNull(),
    integrationId: uuid().references(() => integrationTable.id, {
      onDelete: "set null",
    }),
    integrationHandler: text(),
    message: text(),
    handler: text(),
    allowedHosts: text().array().notNull(),
    state: jsonb().$type<unknown>(),
    createdBy: jsonb().$type<TriggerCreator>().notNull(),
    pausedAt: timestamp(),
    failing: boolean().notNull(),
    schedule: jsonb().$type<TriggerSchedule>(),
    nextRunAt: timestamp(),
    lastRunAt: timestamp(),
    lastRunStatus: text().$type<TriggerRunStatus>(),
    deletedAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    index("trigger_next_run_at_index").on(table.nextRunAt),
    index("trigger_owner_agent_id_index").on(table.ownerAgentId),
    index("trigger_integration_id_index").on(table.integrationId),
    uniqueIndex("trigger_name_live_index")
      .on(table.name)
      .where(sql`${table.deletedAt} is null`),
  ],
);

export const triggerTargetTable = snakeCase.table(
  "trigger_target",
  {
    triggerId: uuid()
      .notNull()
      .references(() => triggerTable.id, { onDelete: "cascade" }),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.triggerId, table.agentId] })],
);

export const triggerRunTable = snakeCase.table(
  "trigger_run",
  {
    id: uuid().primaryKey(),
    triggerId: uuid()
      .notNull()
      .references(() => triggerTable.id, { onDelete: "cascade" }),
    runKey: text().notNull(),
    status: text().$type<TriggerRunStatus>().notNull(),
    event: jsonb().$type<unknown>().notNull(),
    messages: jsonb().$type<TriggerMessage[]>().notNull(),
    newState: jsonb().$type<unknown>(),
    error: text(),
    log: jsonb().$type<TriggerLogEntry[]>().notNull(),
    response: jsonb().$type<TriggerResponse>(),
    inbound: jsonb().$type<InboundDetails>(),
    startedAt: timestamp().notNull().defaultNow(),
    finishedAt: timestamp(),
  },
  (table) => [
    unique("trigger_run_key_unique").on(table.triggerId, table.runKey),
    index("trigger_run_trigger_started_index").on(
      table.triggerId,
      table.startedAt,
    ),
  ],
);
