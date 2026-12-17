import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  jsonb,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  OrganizationEventChange,
  ScopeActor,
} from "@/definitions/scope.defn";

export const organizationTable = snakeCase.table(
  "organization",
  {
    singleton: boolean().primaryKey().default(true),
    instructions: text().notNull().default(""),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [check("organization_singleton", sql`${table.singleton}`)],
);

export const organizationEventTable = snakeCase.table(
  "organization_event",
  {
    id: uuid().primaryKey(),
    actor: jsonb().$type<ScopeActor>().notNull(),
    change: jsonb().$type<OrganizationEventChange>().notNull(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [index().on(table.createdAt, table.id)],
);
