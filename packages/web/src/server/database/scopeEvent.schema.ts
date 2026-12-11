import { index, jsonb, snakeCase, timestamp, uuid } from "drizzle-orm/pg-core";

import type { ScopeActor, ScopeEventChange } from "@/definitions/scope.defn";

import { scopeTable } from "./scope.schema";

export const scopeEventTable = snakeCase.table(
  "scope_event",
  {
    id: uuid().primaryKey(),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "cascade" }),
    actor: jsonb().$type<ScopeActor>().notNull(),
    change: jsonb().$type<ScopeEventChange>().notNull(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [index().on(table.scopeId, table.createdAt, table.id)],
);
