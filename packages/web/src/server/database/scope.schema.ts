import { isNull, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const scopeTable = snakeCase.table(
  "scope",
  {
    id: uuid().primaryKey(),
    parentId: uuid().references((): AnyPgColumn => scopeTable.id, {
      onDelete: "restrict",
    }),
    slug: text().notNull().unique(),
    name: text().notNull(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("scope_single_root")
      .on(sql`(${table.parentId} IS NULL)`)
      .where(isNull(table.parentId)),
    uniqueIndex("scope_name_lower_index").on(
      table.parentId,
      sql`lower(${table.name})`,
    ),
  ],
);
