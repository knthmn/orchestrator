import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";

import type { Cradle } from "@/server/cradle";
import type { Drizzle, Transaction } from "@/server/database/database";
import {
  metricBucketTable,
  metricSeriesTable,
  metricSourceTable,
} from "@/server/database/metrics.schema";
import { bucketStart, seriesKey, TIERS } from "@/server/metrics/buckets";
import {
  METRIC_REGISTRY,
  validateObservation,
  parseSourcePayload,
  type MetricName,
  type Observation,
  type SourcePayload,
} from "@/server/metrics/types";

export type MetricSource = {
  sourceKey: string;
  kind: "gauge" | "model_result";
  at: number;
  payload: SourcePayload;
};

export type MetricBucketRow = typeof metricBucketTable.$inferSelect;
export type MetricSeriesRow = typeof metricSeriesTable.$inferSelect;
export type StoredMetricBucket = MetricBucketRow & {
  agentId: string | null;
  labels: Record<string, string>;
};

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;

export class MetricsRepository {
  constructor(private readonly deps: Pick<Cradle, "database" | "logger">) {}

  async enqueue(
    tx: Transaction,
    source: MetricSource,
    now = Date.now(),
  ): Promise<boolean> {
    if (
      !source.sourceKey ||
      source.sourceKey.length > 512 ||
      !Number.isSafeInteger(source.at)
    ) {
      throw new Error("Invalid metric source identity");
    }
    const horizon = source.kind === "gauge" ? DAY_MS : YEAR_MS;
    if (source.at > now + 60_000 || source.at + horizon <= now) return false;
    const payload = parseSourcePayload(source.payload);
    for (const observation of payload.observations) {
      validateObservation(observation);
      if (
        observation.sourceKey !== source.sourceKey ||
        observation.at !== source.at
      ) {
        throw new Error("Metric observation does not match its source");
      }
    }
    const rows = await tx
      .insert(metricSourceTable)
      .values({
        sourceKey: source.sourceKey,
        sourceKind: source.kind,
        occurredAt: new Date(source.at),
        receivedAt: new Date(now),
        processedAt: null,
        payload,
      })
      .onConflictDoNothing()
      .returning({ key: metricSourceTable.sourceKey });
    return rows.length > 0;
  }

  async writeGauges(
    observations: readonly Observation[],
    now = Date.now(),
  ): Promise<void> {
    await this.deps.database.transaction(async (tx) => {
      for (const observation of [...observations].sort((a, b) =>
        a.sourceKey.localeCompare(b.sourceKey),
      )) {
        const source: MetricSource = {
          sourceKey: observation.sourceKey,
          kind: "gauge",
          at: observation.at,
          payload: { version: 1, observations: [observation] },
        };
        if (!(await this.enqueue(tx, source, now))) continue;
        await this.apply(tx, source.payload, now);
        await tx
          .update(metricSourceTable)
          .set({ processedAt: new Date(now), payload: null })
          .where(eq(metricSourceTable.sourceKey, source.sourceKey));
      }
    });
  }

  async processBatch(limit = 100, now = Date.now()): Promise<number> {
    return this.deps.database.transaction(async (tx) => {
      const sources = await tx
        .select()
        .from(metricSourceTable)
        .where(isNull(metricSourceTable.processedAt))
        .orderBy(asc(metricSourceTable.sourceKey))
        .limit(limit)
        .for("update", { skipLocked: true });
      for (const source of sources) {
        if (source.payload !== null) await this.apply(tx, source.payload, now);
        await tx
          .update(metricSourceTable)
          .set({ processedAt: new Date(now), payload: null })
          .where(eq(metricSourceTable.sourceKey, source.sourceKey));
      }
      return sources.length;
    });
  }

  private async apply(
    tx: Transaction,
    payload: SourcePayload,
    now: number,
  ): Promise<void> {
    for (const observation of [...payload.observations].sort((a, b) =>
      seriesKey(a).localeCompare(seriesKey(b)),
    )) {
      validateObservation(observation);
      const key = seriesKey(observation);
      await tx
        .insert(metricSeriesTable)
        .values({
          metric: observation.metric,
          kind: METRIC_REGISTRY[observation.metric].kind,
          agentId: observation.agentId ?? null,
          labels: observation.labels,
          seriesKey: key,
        })
        .onConflictDoNothing();
      const [series] = await tx
        .select({ id: metricSeriesTable.id })
        .from(metricSeriesTable)
        .where(eq(metricSeriesTable.seriesKey, key));
      if (series === undefined)
        throw new Error("Metric series was not created");
      for (const tier of TIERS) {
        const start = bucketStart(observation.at, tier.seconds);
        if (start + tier.seconds * 1000 + tier.retentionMs <= now) continue;
        const numeric = observation.value !== undefined;
        const table = metricBucketTable;
        const later = sql`(excluded.last_at, excluded.last_source_key collate "C") > (${table.lastAt}, ${table.lastSourceKey} collate "C")`;
        await tx
          .insert(table)
          .values({
            seriesId: series.id,
            resolutionSeconds: tier.seconds,
            bucketStart: new Date(start),
            sampleCount: numeric ? 1 : 0,
            sum: observation.value ?? null,
            min: observation.value ?? null,
            max: observation.value ?? null,
            lastValue: observation.value ?? null,
            lastAt: numeric ? new Date(observation.at) : null,
            lastSourceKey: numeric ? observation.sourceKey : null,
            reportedCount: observation.coverage === "reported" ? 1 : 0,
            missingCount: observation.coverage === "missing" ? 1 : 0,
            unknownCoverageCount: observation.coverage === "unknown" ? 1 : 0,
          })
          .onConflictDoUpdate({
            target: [
              table.seriesId,
              table.resolutionSeconds,
              table.bucketStart,
            ],
            set: {
              sampleCount: sql`${table.sampleCount} + excluded.sample_count`,
              sum: sql`case when ${table.sum} is null and excluded.sum is null then null else coalesce(${table.sum},0) + coalesce(excluded.sum,0) end`,
              min: sql`least(${table.min}, excluded.min)`,
              max: sql`greatest(${table.max}, excluded.max)`,
              lastValue: sql`case when ${table.lastAt} is null or ${later} then excluded.last_value else ${table.lastValue} end`,
              lastAt: sql`case when ${table.lastAt} is null or ${later} then excluded.last_at else ${table.lastAt} end`,
              lastSourceKey: sql`case when ${table.lastAt} is null or ${later} then excluded.last_source_key else ${table.lastSourceKey} end`,
              reportedCount: sql`${table.reportedCount} + excluded.reported_count`,
              missingCount: sql`${table.missingCount} + excluded.missing_count`,
              unknownCoverageCount: sql`${table.unknownCoverageCount} + excluded.unknown_coverage_count`,
            },
          });
      }
    }
  }

  async buckets(
    input: {
      metric: MetricName;
      from: number;
      to: number;
      seconds: number;
      agentIds?: readonly string[];
      labelFilters?: Record<string, string>;
    },
    database: Drizzle | Transaction = this.deps.database,
  ): Promise<StoredMetricBucket[]> {
    if (input.agentIds?.length === 0) return [];
    const rows = await database
      .select({
        bucket: metricBucketTable,
        agentId: metricSeriesTable.agentId,
        labels: metricSeriesTable.labels,
      })
      .from(metricBucketTable)
      .innerJoin(
        metricSeriesTable,
        eq(metricSeriesTable.id, metricBucketTable.seriesId),
      )
      .where(
        and(
          eq(metricSeriesTable.metric, input.metric),
          eq(metricBucketTable.resolutionSeconds, input.seconds),
          gte(metricBucketTable.bucketStart, new Date(input.from)),
          lt(metricBucketTable.bucketStart, new Date(input.to)),
          input.agentIds === undefined
            ? undefined
            : inArray(metricSeriesTable.agentId, [...input.agentIds]),
          ...Object.entries(input.labelFilters ?? {}).map(
            ([key, value]) =>
              sql`${metricSeriesTable.labels}->>${key} = ${value}`,
          ),
        ),
      )
      .orderBy(asc(metricBucketTable.bucketStart))
      .limit(100_001);
    if (rows.length > 100_000)
      throw new Error("Metric query exceeds the internal row limit");
    return rows.map(({ bucket, agentId, labels }) => ({
      ...bucket,
      agentId,
      labels,
    }));
  }

  async snapshot(
    input: Parameters<MetricsRepository["buckets"]>[0],
    pendingKeys: readonly string[],
  ): Promise<{ rows: StoredMetricBucket[]; processedKeys: Set<string> }> {
    return this.deps.database.transaction(
      async (tx) => {
        const rows = await this.buckets(input, tx);
        const processed =
          pendingKeys.length === 0
            ? []
            : await tx
                .select({ key: metricSourceTable.sourceKey })
                .from(metricSourceTable)
                .where(
                  and(
                    sql`${metricSourceTable.sourceKey} in (select jsonb_array_elements_text(${JSON.stringify(pendingKeys)}::jsonb))`,
                    isNotNull(metricSourceTable.processedAt),
                  ),
                );
        return {
          rows,
          processedKeys: new Set(processed.map((row) => row.key)),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async freshness(): Promise<{
    pendingSources: number;
    oldestPendingAt: Date | null;
    importPending: boolean;
  }> {
    const result = await this.deps.database.execute<{
      pending: string;
      oldest: string | null;
      importing: boolean;
    }>(sql`select
      (select count(*) from metric_source where processed_at is null) as pending,
      (select min(occurred_at) from metric_source where processed_at is null) as oldest,
      exists(select 1 from durable_session s join agent a on a.desk_session_id=s.id
        where not exists(select 1 from metric_import_cursor c where c.durable_session_key=s.key and c.import_version=1 and c.completed_at is not null)) as importing`);
    const row = result.rows[0];
    return {
      pendingSources: Number(row?.pending ?? 0),
      oldestPendingAt: row?.oldest ? new Date(row.oldest) : null,
      importPending: row?.importing ?? true,
    };
  }

  async cleanup(now = Date.now()): Promise<boolean> {
    let complete = true;
    for (const tier of TIERS) {
      const removed = await this.deps.database
        .execute(sql`delete from metric_bucket where (series_id,resolution_seconds,bucket_start) in
        (select series_id,resolution_seconds,bucket_start from metric_bucket where resolution_seconds=${tier.seconds}
          and bucket_start <= ${new Date(now - tier.retentionMs - tier.seconds * 1000)} limit 10000)`);
      if ((removed.rowCount ?? 0) >= 10000) complete = false;
    }
    const removedSources = await this.deps.database
      .execute(sql`delete from metric_source where source_key in
      (select source_key from metric_source where processed_at is not null and
        ((source_kind='gauge' and occurred_at <= ${new Date(now - DAY_MS)}) or
         (source_kind='model_result' and occurred_at <= ${new Date(now - YEAR_MS)})) limit 10000)`);
    return complete && (removedSources.rowCount ?? 0) < 10000;
  }
}
