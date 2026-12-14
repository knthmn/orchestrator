import {
  boolean,
  index,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";
import { scopeTable } from "./scope.schema";
import { triggerTable } from "./trigger.schema";

export const secretTable = snakeCase.table(
  "secret",
  {
    id: uuid().primaryKey(),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "restrict" }),
    key: text().notNull(),
    description: text().notNull(),
    includeChildScopes: boolean().notNull().default(true),
    value: text(),
    valueSetAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("secret_scope_key_index").on(table.scopeId, table.key),
    index("secret_key_index").on(table.key),
  ],
);

export const secretAgentTable = snakeCase.table(
  "secret_agent",
  {
    id: uuid().primaryKey().defaultRandom(),
    secretId: uuid()
      .notNull()
      .references(() => secretTable.id, { onDelete: "cascade" }),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
    grantedByAgentId: uuid().references(() => agentTable.id, {
      onDelete: "restrict",
    }),
    grantedByUserId: text().references(() => userTable.id, {
      onDelete: "restrict",
    }),
    grantedByName: text(),
    delegated: boolean().notNull().default(false),
    grantedAt: timestamp().defaultNow(),
  },
  (table) => [
    unique("secret_agent_source_index")
      .on(
        table.secretId,
        table.agentId,
        table.grantedByAgentId,
        table.grantedByUserId,
      )
      .nullsNotDistinct(),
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

export const secretReachChangeTable = snakeCase.table(
  "secret_reach_change",
  {
    id: uuid().primaryKey().defaultRandom(),
    secretId: uuid()
      .notNull()
      .references(() => secretTable.id, { onDelete: "cascade" }),
    actorId: text().notNull(),
    actorName: text().notNull(),
    includeChildScopes: boolean().notNull(),
    changedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [index().on(table.secretId, table.changedAt)],
);
