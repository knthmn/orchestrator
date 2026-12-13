import { isNotNull, isNull, sql } from "drizzle-orm";
import {
  boolean,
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

import type { IntegrationCommandGrant } from "@/definitions/integration.defn";
import type { StoredConfig } from "@/server/integrations/config";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";
import { scopeTable } from "./scope.schema";

export const integrationTable = snakeCase.table(
  "integration",
  {
    id: uuid().primaryKey(),
    includeDescendants: boolean().notNull().default(true),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "restrict" }),
    agentId: uuid().references(() => agentTable.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    name: text().notNull(),
    authMode: text({ enum: ["token", "github_app"] }).notNull(),
    credentialCiphertext: text(),
    signingCiphertext: text(),
    signingSecretIgnoredAt: timestamp(),
    signingSecretRecordedAt: timestamp(),
    allowUnknownSenders: boolean().notNull().default(false),
    config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("integration_scope_kind_index")
      .on(table.scopeId, table.kind)
      .where(isNull(table.agentId)),
    uniqueIndex("integration_agent_kind_index")
      .on(table.agentId, table.kind)
      .where(isNotNull(table.agentId)),
  ],
);

export const integrationCommandGrantTable = snakeCase.table(
  "integration_command_grant",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    includeDescendants: boolean().notNull().default(true),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.integrationId, table.scopeId] })],
);

export const integrationReachChangeTable = snakeCase.table(
  "integration_reach_change",
  {
    id: uuid().primaryKey().defaultRandom(),
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    actorId: text().notNull(),
    actorName: text().notNull(),
    includeDescendants: boolean().notNull(),
    commandGrants: jsonb().$type<IntegrationCommandGrant[]>().notNull(),
    changedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [index().on(table.integrationId, table.changedAt)],
);

export const integrationConfigChangeTable = snakeCase.table(
  "integration_config_change",
  {
    id: uuid().primaryKey().defaultRandom(),
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    actor: jsonb()
      .$type<{ type: "agent" | "person"; id: string; name: string }>()
      .notNull(),
    field: text().notNull(),
    label: text().notNull(),
    columns: jsonb().$type<string[]>().notNull(),
    before: jsonb().$type<StoredConfig[string]>().notNull(),
    after: jsonb().$type<StoredConfig[string]>().notNull(),
    changedAt: timestamp()
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index("integration_config_change_history_index").on(
      table.integrationId,
      table.changedAt,
      table.id,
    ),
  ],
);

export const integrationObjectTable = snakeCase.table(
  "integration_object",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    objectRef: text().notNull(),
    agentId: uuid().references(() => agentTable.id, { onDelete: "cascade" }),
    scopeId: uuid().references(() => scopeTable.id, { onDelete: "cascade" }),
    ownedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.objectRef] }),
    index("integration_object_agent_index").on(table.agentId),
    index("integration_object_scope_index").on(table.scopeId),
    check(
      "integration_object_one_owner",
      sql`(${table.agentId} is null) <> (${table.scopeId} is null)`,
    ),
  ],
);

export const externalIdentityTable = snakeCase.table(
  "external_identity",
  {
    kind: text().notNull(),
    externalUserId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    handle: text(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.externalUserId] }),
    index("external_identity_user_index").on(table.userId),
  ],
);
