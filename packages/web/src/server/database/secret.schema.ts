import {
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { agentTable } from "./agent.schema";
import { triggerTable } from "./trigger.schema";

export const secretTable = snakeCase.table("secret", {
  id: uuid().primaryKey(),
  key: text().notNull().unique(),
  description: text().notNull(),
  value: text(),
  valueSetAt: timestamp(),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});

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
