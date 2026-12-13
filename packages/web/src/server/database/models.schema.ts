import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  jsonb,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { QuotaCacheEntry } from "pi-quota";

import type {
  EndpointModel,
  ModelConnectionId,
  ModelConnectionKind,
} from "@/definitions/modelConnection.defn";
import type { ModelPoolId, PoolEntry } from "@/definitions/modelPool.defn";
import type { CatalogSnapshot } from "@/server/models/catalogSnapshot";

export const modelConnectionTable = snakeCase.table(
  "model_connection",
  {
    id: text().$type<ModelConnectionId>().primaryKey(),
    kind: text().$type<ModelConnectionKind>().notNull(),
    name: text().notNull(),
    capacityWeight: doublePrecision().notNull().default(1),
    baseUrl: text(),
    models: jsonb().$type<EndpointModel[]>(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    check(
      "model_connection_capacity_weight_check",
      sql`${table.capacityWeight} > 0 and ${table.capacityWeight} < 'Infinity'::double precision`,
    ),
    uniqueIndex("model_connection_name_lower_index").on(
      sql`lower(${table.name})`,
    ),
  ],
);

export const modelCatalogTable = snakeCase.table("model_catalog", {
  key: text().primaryKey(),
  connectionId: text()
    .$type<ModelConnectionId>()
    .references(() => modelConnectionTable.id, { onDelete: "cascade" }),
  snapshot: jsonb().$type<CatalogSnapshot>().notNull(),
});

export const modelConnectionActivityTable = snakeCase.table(
  "model_connection_activity",
  {
    connectionId: text()
      .$type<ModelConnectionId>()
      .notNull()
      .references(() => modelConnectionTable.id, { onDelete: "cascade" }),
    sessionKey: text().notNull(),
    lastRequestedAt: timestamp().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.connectionId, table.sessionKey] }),
    index("model_connection_activity_time_index").on(table.lastRequestedAt),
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

export const modelPoolTable = snakeCase.table(
  "model_pool",
  {
    id: uuid().$type<ModelPoolId>().primaryKey(),
    name: text().notNull(),
    isDefault: boolean().notNull(),
    entries: jsonb().$type<PoolEntry[]>().notNull(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("model_pool_name_lower_index").on(sql`lower(${table.name})`),
    uniqueIndex("model_pool_default_index")
      .on(table.isDefault)
      .where(sql`${table.isDefault}`),
  ],
);

export const modelPoolPickTable = snakeCase.table("model_pool_pick", {
  sessionKey: text().primaryKey(),
  poolId: uuid()
    .$type<ModelPoolId>()
    .notNull()
    .references(() => modelPoolTable.id, { onDelete: "cascade" }),
  connectionId: text()
    .$type<ModelConnectionId>()
    .notNull()
    .references(() => modelConnectionTable.id, { onDelete: "cascade" }),
  modelId: text().notNull(),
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
