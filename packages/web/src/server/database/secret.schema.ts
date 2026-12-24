import { isNotNull, sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { ScopeActor } from "@/definitions/scope.defn";
import type { PrivateSecretPurpose } from "@/definitions/trigger.defn";

import { agentTable } from "./agent.schema";
import { scopeTable } from "./scope.schema";
import { triggerTable } from "./trigger.schema";

export const secretTable = snakeCase.table(
  "secret",
  {
    id: uuid().primaryKey(),
    key: text().notNull(),
    description: text().notNull(),
    declaredByAgentId: uuid().references(() => agentTable.id, {
      onDelete: "set null",
    }),
    value: text(),
    valueSetAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [uniqueIndex("secret_key_index").on(table.key)],
);

export const secretGrantTable = snakeCase.table(
  "secret_grant",
  {
    id: uuid().primaryKey().defaultRandom(),
    secretId: uuid()
      .notNull()
      .references(() => secretTable.id, { onDelete: "cascade" }),
    agentId: uuid().references(() => agentTable.id, { onDelete: "cascade" }),
    scopeId: uuid().references(() => scopeTable.id, { onDelete: "cascade" }),
    triggerId: uuid().references(() => triggerTable.id, {
      onDelete: "cascade",
    }),
    grantedBy: jsonb().$type<ScopeActor>(),
    grantedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("secret_grant_agent_index")
      .on(table.secretId, table.agentId)
      .where(isNotNull(table.agentId)),
    uniqueIndex("secret_grant_scope_index")
      .on(table.secretId, table.scopeId)
      .where(isNotNull(table.scopeId)),
    index("secret_grant_agent_id_index").on(table.agentId),
    uniqueIndex("secret_grant_trigger_index")
      .on(table.secretId, table.triggerId)
      .where(isNotNull(table.triggerId)),
    index("secret_grant_scope_id_index").on(table.scopeId),
    index("secret_grant_trigger_id_index").on(table.triggerId),
    check(
      "secret_grant_recipient_check",
      sql`num_nonnulls(${table.agentId}, ${table.scopeId}, ${table.triggerId}) = 1`,
    ),
  ],
);

export const secretTriggerTable = snakeCase.table(
  "secret_trigger",
  {
    secretId: uuid()
      .notNull()
      .references(() => secretTable.id, { onDelete: "cascade" }),
    triggerId: uuid()
      .notNull()
      .references(() => triggerTable.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.secretId, table.triggerId] })],
);

export const triggerSecretTable = snakeCase.table(
  "trigger_secret",
  {
    id: uuid().primaryKey(),
    triggerId: uuid()
      .notNull()
      .references(() => triggerTable.id, { onDelete: "cascade" }),
    purpose: text().$type<PrivateSecretPurpose>().notNull(),
    name: text().notNull(),
    value: text().notNull(),
    setBy: jsonb().$type<ScopeActor>().notNull(),
    setAt: timestamp().notNull(),
  },
  (table) => [
    uniqueIndex("trigger_secret_name_index").on(
      table.triggerId,
      table.purpose,
      table.name,
    ),
    uniqueIndex("trigger_secret_signing_index")
      .on(table.triggerId)
      .where(sql`${table.purpose} = 'signing'`),
  ],
);
