import {
  index,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { agentTable } from "./agent.schema";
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
    secretId: uuid()
      .notNull()
      .references(() => secretTable.id, { onDelete: "cascade" }),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.secretId, table.agentId] })],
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
