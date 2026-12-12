import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import type {
  MetricKind,
  MetricLabels,
  MetricName,
  SourcePayload,
} from "../metrics/types";
import { agentTable } from "./agent.schema";
import { durableSessionTable } from "./durable.schema";

export const metricSeriesTable = snakeCase.table(
  "metric_series",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    metric: text().$type<MetricName>().notNull(),
    kind: text().$type<MetricKind>().notNull(),
    agentId: uuid().references(() => agentTable.id, { onDelete: "restrict" }),
    labels: jsonb().$type<MetricLabels>().notNull(),
    seriesKey: text().notNull().unique(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("metric_series_metric_agent_index").on(table.metric, table.agentId),
    check(
      "metric_series_kind_check",
      sql`${table.kind} in ('gauge', 'counter')`,
    ),
    check(
      "metric_series_labels_check",
      sql`jsonb_typeof(${table.labels}) = 'object'`,
    ),
  ],
);

export const metricBucketTable = snakeCase.table(
  "metric_bucket",
  {
    seriesId: bigint({ mode: "number" })
      .notNull()
      .references(() => metricSeriesTable.id, { onDelete: "restrict" }),
    resolutionSeconds: integer().notNull(),
    bucketStart: timestamp({ withTimezone: true }).notNull(),
    sampleCount: bigint({ mode: "number" }).notNull(),
    sum: doublePrecision(),
    min: doublePrecision(),
    max: doublePrecision(),
    lastValue: doublePrecision(),
    lastAt: timestamp({ withTimezone: true }),
    lastSourceKey: varchar({ length: 512 }),
    reportedCount: bigint({ mode: "number" }).notNull(),
    missingCount: bigint({ mode: "number" }).notNull(),
    unknownCoverageCount: bigint({ mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.seriesId, table.resolutionSeconds, table.bucketStart],
    }),
    index("metric_bucket_retention_index").on(
      table.resolutionSeconds,
      table.bucketStart,
    ),
    check(
      "metric_bucket_resolution_check",
      sql`${table.resolutionSeconds} in (10, 60, 600, 3600)`,
    ),
    check(
      "metric_bucket_counts_check",
      sql`${table.sampleCount} >= 0 and ${table.reportedCount} >= 0 and ${table.missingCount} >= 0 and ${table.unknownCoverageCount} >= 0`,
    ),
    check(
      "metric_bucket_values_check",
      sql`(${table.sampleCount} = 0 and ${table.sum} is null and ${table.min} is null and ${table.max} is null and ${table.lastValue} is null and ${table.lastAt} is null and ${table.lastSourceKey} is null) or (${table.sampleCount} > 0 and ${table.sum} is not null and ${table.min} is not null and ${table.max} is not null and ${table.lastValue} is not null and ${table.lastAt} is not null and ${table.lastSourceKey} is not null)`,
    ),
  ],
);

export const metricSourceTable = snakeCase.table(
  "metric_source",
  {
    sourceKey: varchar({ length: 512 }).primaryKey(),
    sourceKind: text().$type<"gauge" | "model_result">().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp({ withTimezone: true }),
    payload: jsonb().$type<SourcePayload>(),
  },
  (table) => [
    index("metric_source_pending_index")
      .on(table.receivedAt, table.sourceKey)
      .where(sql`${table.processedAt} is null`),
    index("metric_source_retention_index").on(
      table.sourceKind,
      table.occurredAt,
    ),
    check(
      "metric_source_kind_check",
      sql`${table.sourceKind} in ('gauge', 'model_result')`,
    ),
    check("metric_source_key_check", sql`length(${table.sourceKey}) > 0`),
  ],
);

export const metricImportCursorTable = snakeCase.table(
  "metric_import_cursor",
  {
    importVersion: integer().notNull(),
    durableSessionKey: integer()
      .notNull()
      .references(() => durableSessionTable.key, { onDelete: "restrict" }),
    throughCommitSeq: bigint({ mode: "number" }).notNull(),
    throughEntryId: bigint({ mode: "number" }).notNull(),
    initialHighWaterSeq: bigint({ mode: "number" }).notNull(),
    completedAt: timestamp({ withTimezone: true }),
    status: varchar({ length: 32 })
      .$type<"pending" | "running" | "complete" | "error">()
      .notNull(),
    errorCode: varchar({ length: 64 }).$type<
      | "invalid_metadata"
      | "missing_attribution"
      | "missing_timestamp"
      | "storage_error"
    >(),
  },
  (table) => [
    primaryKey({ columns: [table.importVersion, table.durableSessionKey] }),
    check(
      "metric_import_cursor_position_check",
      sql`${table.importVersion} > 0 and ${table.throughCommitSeq} >= 0 and ${table.throughEntryId} >= 0 and ${table.initialHighWaterSeq} >= 0`,
    ),
    check(
      "metric_import_cursor_status_check",
      sql`${table.status} in ('pending', 'running', 'complete', 'error')`,
    ),
    check(
      "metric_import_cursor_error_check",
      sql`${table.errorCode} in ('invalid_metadata', 'missing_attribution', 'missing_timestamp', 'storage_error')`,
    ),
  ],
);
