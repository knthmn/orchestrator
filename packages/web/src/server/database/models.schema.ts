import { sql } from "drizzle-orm";
import {
  jsonb,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { QuotaCacheEntry } from "pi-quota";

import type {
  EndpointModel,
  ModelConnectionId,
  ModelConnectionKind,
  ThinkingLevel,
} from "@/definitions/modelConnection.defn";
import type { ModelTierName } from "@/definitions/modelTier.defn";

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

export const modelTierTable = snakeCase.table("model_tier", {
  tier: text().$type<ModelTierName>().primaryKey(),
  connectionId: text()
    .$type<ModelConnectionId>()
    .notNull()
    .references(() => modelConnectionTable.id, { onDelete: "cascade" }),
  modelId: text().notNull(),
  thinkingLevel: text().$type<ThinkingLevel>().notNull(),
  updatedAt: timestamp().notNull().defaultNow(),
});

export const modelQuotaTable = snakeCase.table("model_quota", {
  connectionId: text()
    .$type<ModelConnectionId>()
    .primaryKey()
    .references(() => modelConnectionTable.id, { onDelete: "cascade" }),
  entry: jsonb().$type<QuotaCacheEntry & { generation?: string }>().notNull(),
  updatedAt: timestamp().notNull().defaultNow(),
});
