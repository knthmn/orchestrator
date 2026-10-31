import { sql } from "drizzle-orm";
import {
  jsonb,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import type {
  EndpointModel,
  ModelConnectionId,
  ModelConnectionKind,
} from "@/definitions/modelConnection.defn";

export const modelConnectionTable = snakeCase.table(
  "model_connection",
  {
    id: text().$type<ModelConnectionId>().primaryKey(),
    kind: text().$type<ModelConnectionKind>().notNull(),
    name: text().notNull(),
    baseUrl: text(),
    models: jsonb().$type<EndpointModel[]>(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("model_connection_name_lower_index").on(
      sql`lower(${table.name})`,
    ),
  ],
);

export const modelCredentialTable = snakeCase.table("model_credential", {
  connectionId: text()
    .$type<ModelConnectionId>()
    .primaryKey()
    .references(() => modelConnectionTable.id, { onDelete: "cascade" }),
  type: text().$type<"api_key" | "oauth">().notNull(),
  secret: text().notNull(),
  updatedAt: timestamp().notNull().defaultNow(),
});
