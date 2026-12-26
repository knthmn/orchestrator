import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Observation } from "@/server/metrics/types";
import { useTestDependencies } from "@/server/testUtils";

import { MetricsService } from "./MetricsService";

function gauge(
  at: number,
  value: number,
  connection: string,
  suffix: string,
): Observation {
  return {
    metric: "quota_used",
    labels: { connection, window: "5h" },
    at,
    value,
    sourceKey: `read:${suffix}`,
  };
}

describe("MetricsService", () => {
  const { getContainer } = useTestDependencies();

  it("does not read desk history on startup, while idle or for freshness", async () => {
    const { database, logger, metricsRepository } = getContainer().cradle;
    const now = Date.now();
    const trace = vi.spyOn(logger, "trace");
    const service = new MetricsService({ metricsRepository, logger });
    try {
      service.start();
      await service.stop();
      service.start();
      await service.stop();
      const result = (
        await service.read(
          {
            metric: "tokens_input",
            from: now - 60_000,
            to: now,
            groupBy: "total",
            aggregation: "sum",
          },
          now,
        )
      )._unsafeUnwrap();
      expect(result.freshness).toEqual({
        pendingSources: 0,
        oldestPendingAt: null,
        provisional: false,
        droppedGaugeSamples: 0,
      });
      await database.execute(sql`select 1 as marker`);
      const queries = trace.mock.calls.map(([value]) => JSON.stringify(value));
      expect(queries.some((query) => query.includes("metric_source"))).toBe(
        true,
      );
      expect(queries.some((query) => query.includes("marker"))).toBe(true);
      expect(queries.filter((query) => query.includes("durable_"))).toEqual([]);
    } finally {
      trace.mockRestore();
    }
  });

  it("merges time samples within series then sums series, and does not duplicate a flush", async () => {
    const { metrics } = getContainer().cradle;
    const now = Date.now();
    const from = Math.floor((now - 60_000) / 600_000) * 600_000;
    metrics.recordGauge(gauge(from + 1000, 0.2, "first", "first-a"));
    metrics.recordGauge(gauge(from + 2000, 0.4, "first", "first-b"));
    metrics.recordGauge(gauge(from + 3000, 0.8, "second", "second-a"));
    const input = {
      metric: "quota_used",
      from,
      to: now,
      groupBy: "total",
      aggregation: "avg",
      stepSeconds: 600,
    } as const;
    const before = (await metrics.read(input, now))._unsafeUnwrap();
    const values = before.groups
      .flatMap((group) => group.points.map((point) => point.value))
      .filter((value) => value !== null);
    expect(values).toHaveLength(1);
    expect(values[0]).toBeCloseTo(1.1);
    expect(before.freshness.provisional).toBe(true);
    await metrics.flush(now);
    const after = (await metrics.read(input, now))._unsafeUnwrap();
    expect(after.groups).toEqual(before.groups);
    expect(after.freshness.provisional).toBe(false);
  });

  it("returns gaps rather than zero and reports bounds for partial buckets", async () => {
    const { metrics } = getContainer().cradle;
    const now = 1_800_000_123_456;
    const result = (
      await metrics.read(
        {
          metric: "machine_memory_bytes",
          from: now - 19_000,
          to: now,
          agentIds: [],
          groupBy: "total",
          aggregation: "avg",
        },
        now,
      )
    )._unsafeUnwrap();
    expect(result.resolutionSeconds).toBe(10);
    expect(
      result.groups[0]?.points.every((point) => point.value === null),
    ).toBe(true);
    const last = result.groups[0]?.points.at(-1);
    expect(last?.partial).toBe(true);
    expect(last?.elapsedSeconds).toBeCloseTo(3.456);
    expect(result.effectiveFrom).toBeLessThanOrEqual(now - 19_000);
    expect(result.effectiveTo).toBeGreaterThan(now);
  });

  it("selects retained tiers, validates steps and rejects counter averages", async () => {
    const { metrics } = getContainer().cradle;
    const now = Date.now();
    for (const [age, expected] of [
      [3_600_000, 10],
      [86_400_000, 60],
      [7 * 86_400_000, 600],
      [90 * 86_400_000, 3600],
    ] as const) {
      const result = (
        await metrics.read(
          {
            metric: "tokens_output",
            from: now - age,
            to: now,
            groupBy: "total",
            aggregation: "sum",
          },
          now,
        )
      )._unsafeUnwrap();
      expect(result.resolutionSeconds).toBe(expected);
    }
    expect(
      (
        await metrics.read(
          {
            metric: "tokens_output",
            from: now - 1000,
            to: now,
            groupBy: "total",
            aggregation: "avg",
          },
          now,
        )
      ).isErr(),
    ).toBe(true);
    expect(
      (
        await metrics.read(
          {
            metric: "quota_used",
            from: now - 1000,
            to: now,
            groupBy: "total",
            aggregation: "last",
            stepSeconds: 11,
          },
          now,
        )
      ).isErr(),
    ).toBe(true);
  });
  it("buffers a delayed reading by admission age, not event age", async () => {
    const { metrics } = getContainer().cradle;
    const now = Date.now();
    metrics.recordGauge(gauge(now - 120_000, 0.5, "late", "late-a"));
    await metrics.flush(now);
    const result = (
      await metrics.read(
        {
          metric: "quota_used",
          from: now - 180_000,
          to: now,
          groupBy: { label: "connection" },
          aggregation: "last",
          labelFilters: { connection: "late" },
        },
        now,
      )
    )._unsafeUnwrap();
    expect(result.groups[0]?.labelValue).toBe("late");
    expect(result.groups[0]?.points.some((point) => point.value === 0.5)).toBe(
      true,
    );
  });

  it("reconciles buffered samples after a committed flush loses its acknowledgement", async () => {
    const { metrics, metricsRepository } = getContainer().cradle;
    const now = Date.now();
    const at = Math.floor((now - 30_000) / 10_000) * 10_000;
    metrics.recordGauge(gauge(at + 100, 0.1, "uncertain", "uncertain-a"));
    await metrics.flush(now);
    metrics.recordGauge(gauge(at + 200, 0.3, "uncertain", "uncertain-b"));
    const original = metricsRepository.writeGauges.bind(metricsRepository);
    const spy = vi
      .spyOn(metricsRepository, "writeGauges")
      .mockImplementationOnce(async (rows, time) => {
        await original(rows, time);
        throw new Error("acknowledgement lost");
      });
    await expect(metrics.flush(now)).rejects.toThrow("acknowledgement lost");
    const result = (
      await metrics.read(
        {
          metric: "quota_used",
          from: at,
          to: at + 1000,
          groupBy: "total",
          labelFilters: { connection: "uncertain" },
          aggregation: "avg",
        },
        now,
      )
    )._unsafeUnwrap();
    expect(result.groups[0]?.points[0]?.value).toBeCloseTo(0.2);
    expect(result.groups[0]?.points[0]?.sampleCount).toBe(2);
    await metrics.flush(now);
    spy.mockRestore();
  });

  it("selects a tier covering expanded bounds of a coarser requested step", async () => {
    const { metrics, metricsRepository, database } = getContainer().cradle;
    const now = Math.floor(Date.now() / 86400_000) * 86400_000 + 12 * 3600_000;
    const at = now - 3 * 3600_000;
    const sourceKey = "daily-range-result";
    await database.transaction(async (tx) => {
      await metricsRepository.enqueue(
        tx,
        {
          sourceKey,
          kind: "model_result",
          at,
          payload: {
            version: 1,
            observations: [
              {
                metric: "tokens_output",
                labels: { connection: "daily-range" },
                at,
                value: 10,
                sourceKey,
                coverage: "reported",
              },
            ],
          },
        },
        now,
      );
    });
    await metricsRepository.processBatch(100, now);
    await metricsRepository.cleanup(now);
    const result = (
      await metrics.read(
        {
          metric: "tokens_output",
          from: now - 60_000,
          to: now,
          groupBy: "total",
          labelFilters: { connection: "daily-range" },
          aggregation: "sum",
          stepSeconds: 86400,
        },
        now,
      )
    )._unsafeUnwrap();
    expect(result.resolutionSeconds).toBe(60);
    expect(result.groups[0]?.points[0]?.value).toBe(10);
  });
});
