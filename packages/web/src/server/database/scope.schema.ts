import { sql } from "drizzle-orm";
import {
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { ScopeColor } from "@/definitions/scope.defn";

export const scopeTable = snakeCase.table(
  "scope",
  {
    id: uuid().primaryKey(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    color: text().$type<ScopeColor>().notNull().default("gray"),
    instructions: text().notNull(),
    trustPolicy: text().notNull().default(""),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("scope_name_lower_index").on(sql`lower(${table.name})`),
  ],
);
