import { isNull, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  index,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { ScopeColor } from "@/definitions/scope.defn";

import { agentTable } from "./agent.schema";

export const scopeTable = snakeCase.table(
  "scope",
  {
    id: uuid().primaryKey(),
    parentId: uuid().references((): AnyPgColumn => scopeTable.id, {
      onDelete: "restrict",
    }),
    slug: text().notNull().unique(),
    name: text().notNull(),
    color: text().$type<ScopeColor>().notNull().default("gray"),
    instructions: text().notNull(),
    defaultAgentId: uuid().references((): AnyPgColumn => agentTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    index("scope_default_agent_id_index").on(table.defaultAgentId),
    uniqueIndex("scope_single_root")
      .on(sql`(${table.parentId} IS NULL)`)
      .where(isNull(table.parentId)),
    uniqueIndex("scope_name_lower_index").on(
      table.parentId,
      sql`lower(${table.name})`,
    ),
  ],
);
