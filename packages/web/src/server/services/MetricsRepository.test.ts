import { eq, isNotNull, sql } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import {
  metricBucketTable,
  metricSourceTable,
} from "@/server/database/metrics.schema";
import type { Observation } from "@/server/metrics/types";
import { useTestDependencies } from "@/server/testUtils";

const labels = { connection: "demo", model: "demo", subagent: "" };

function observation(
  at: number,
  sourceKey: string,
  value?: number,
): Observation {
  return {
    metric: "tokens_output",
    labels,
    at,
    sourceKey,
    coverage: value === undefined ? "missing" : "reported",
    ...(value === undefined ? {} : { value }),
  };
}

describe("MetricsRepository", () => {
  const { getContainer } = useTestDependencies();

  it("deduplicates queue and worker replays and preserves missing versus zero", async () => {
    const { database, metricsRepository } = getContainer().cradle;
    const at = Date.now();
    for (const item of [
      observation(at, "result:a", 0),
      observation(at, "result:b"),
      observation(at, "result:a", 0),
    ]) {
      await database.transaction(async (tx) => {
        await metricsRepository.enqueue(tx, {
          sourceKey: item.sourceKey,
          at,
          kind: "model_result",
          payload: { version: 1, observations: [item] },
        });
      });
    }
    expect(await metricsRepository.processBatch()).toBe(2);
    expect(await metricsRepository.processBatch()).toBe(0);
    const rows = await database.select().from(metricBucketTable);
    expect(rows).toHaveLength(4);
    expect(
      rows.every(
        (row) =>
          row.sampleCount === 1 &&
          row.sum === 0 &&
          row.reportedCount === 1 &&
          row.missingCount === 1,
      ),
    ).toBe(true);
    await database.transaction(async (tx) => {
      await metricsRepository.enqueue(tx, {
        sourceKey: "result:a",
        at,
        kind: "model_result",
        payload: { version: 1, observations: [observation(at, "result:a", 0)] },
      });
    });
    expect(await metricsRepository.processBatch()).toBe(0);
    const sources = await database.select().from(metricSourceTable);
    expect(
      sources.every((row) => row.payload === null && row.processedAt !== null),
    ).toBe(true);
  });

  it("rolls back source admission with its caller transaction", async () => {
    const { database, metricsRepository } = getContainer().cradle;
    const at = Date.now();
    await expect(
      database.transaction(async (tx) => {
        await metricsRepository.enqueue(tx, {
          sourceKey: "rollback",
          at,
          kind: "model_result",
          payload: {
            version: 1,
            observations: [observation(at, "rollback", 10)],
          },
        });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(
      await database
        .select()
        .from(metricSourceTable)
        .where(eq(metricSourceTable.sourceKey, "rollback")),
    ).toEqual([]);
  });

  it("keeps last gauges by event time and rejects duplicate uncertain flushes", async () => {
    const { database, metricsRepository } = getContainer().cradle;
    const at = Math.floor(Date.now() / 60_000) * 60_000;
    const gauge = (offset: number, value: number): Observation => ({
      metric: "quota_used",
      labels: { connection: "quota-demo", window: "5h" },
      at: at + offset,
      value,
      sourceKey: `quota:${String(offset)}`,
    });
    const batch = [gauge(200, 0.3), gauge(100, 0.9)];
    await metricsRepository.writeGauges(batch);
    await metricsRepository.writeGauges(batch);
    const rows = await metricsRepository.buckets({
      metric: "quota_used",
      from: at,
      to: at + 60_000,
      seconds: 60,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sampleCount: 2,
      lastValue: 0.3,
      min: 0.3,
      max: 0.9,
    });
    expect(
      (
        await database
          .select()
          .from(metricSourceTable)
          .where(eq(metricSourceTable.sourceKey, "quota:200"))
      )[0]?.payload,
    ).toBeNull();
  });

  it("writes all retained tiers and expires only whole old buckets", async () => {
    const { database, metricsRepository } = getContainer().cradle;
    const now = Date.now();
    const at = now - 3 * 86400_000;
    const item = observation(at, "old-result", 10);
    await database.transaction(async (tx) => {
      await metricsRepository.enqueue(
        tx,
        {
          sourceKey: item.sourceKey,
          at,
          kind: "model_result",
          payload: { version: 1, observations: [item] },
        },
        now,
      );
    });
    await metricsRepository.processBatch(100, now);
    const rows = await database
      .select()
      .from(metricBucketTable)
      .where(eq(metricBucketTable.lastSourceKey, "old-result"));
    expect(
      rows.map((row) => row.resolutionSeconds).sort((a, b) => a - b),
    ).toEqual([600, 3600]);
    await metricsRepository.cleanup(now + 366 * 86400_000);
    expect(
      await database
        .select()
        .from(metricBucketTable)
        .where(isNotNull(metricBucketTable.seriesId)),
    ).toEqual([]);
    expect(
      await database
        .select()
        .from(metricSourceTable)
        .where(eq(metricSourceTable.sourceKey, "old-result")),
    ).toEqual([]);
    const result = await database.execute<{ count: string }>(
      sql`select count(*) from metric_series`,
    );
    expect(Number(result.rows[0]?.count)).toBeGreaterThan(0);
  });
  it("continues bounded cleanup until expiration backlog is drained", async () => {
    const { database, metricsRepository } = getContainer().cradle;
    const now = Date.now();
    await database.execute(sql`insert into metric_series(metric,kind,agent_id,labels,series_key)
      values('machine_memory_bytes','gauge',null,'{}'::jsonb,'cleanup-fixture')`);
    await database.execute(sql`insert into metric_bucket(series_id,resolution_seconds,bucket_start,sample_count,reported_count,missing_count,unknown_coverage_count)
      select s.id,10,${new Date(now - 2 * 86400_000)}::timestamptz - n * interval '10 seconds',0,0,0,0
      from metric_series s cross join generate_series(1,10001) n where s.series_key='cleanup-fixture'`);
    expect(await metricsRepository.cleanup(now)).toBe(false);
    expect(await metricsRepository.cleanup(now)).toBe(true);
  });
});
