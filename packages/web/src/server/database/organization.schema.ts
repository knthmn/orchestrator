import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  snakeCase,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const organizationTable = snakeCase.table(
  "organization",
  {
    singleton: boolean().primaryKey().default(true),
    instructions: text().notNull().default(""),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [check("organization_singleton", sql`${table.singleton}`)],
);
