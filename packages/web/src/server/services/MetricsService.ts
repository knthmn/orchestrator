import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import {
  bucketStart,
  emptyBucket,
  mergeBuckets,
  observationBucket,
  TIERS,
  type BucketAggregate,
} from "@/server/metrics/buckets";
import {
  METRIC_REGISTRY,
  validateObservation,
  type MetricName,
  type Observation,
} from "@/server/metrics/types";
import type { StoredMetricBucket } from "@/server/services/MetricsRepository";

export type MetricsReadInput = {
  metric: MetricName;
  from: number;
  to: number;
  agentIds?: readonly string[];
  labelFilters?: Record<string, string>;
  groupBy: "total" | "agent" | { label: string };
  stepSeconds?: number;
  aggregation: "avg" | "max" | "last" | "sum";
  groupAggregation?: "sum" | "avg" | "max";
};

export type MetricsPoint = {
  at: number;
  end: number;
  elapsedSeconds: number;
  partial: boolean;
  value: number | null;
  sum: number | null;
  min: number | null;
  max: number | null;
  lastSourceKey: string | null;
  lastAt: number | null;
  lastValue: number | null;
  sampleCount: number;
  reportedCount: number;
  missingCount: number;
  unknownCoverageCount: number;
};

export type MetricsReadResult = {
  resolutionSeconds: number;
  stepSeconds: number;
  effectiveFrom: number;
  effectiveTo: number;
  availableFrom: number;
  truncated: boolean;
  groups: { key: string; labelValue?: string | null; points: MetricsPoint[] }[];
  freshness: {
    pendingSources: number;
    oldestPendingAt: Date | null;
    importPending: boolean;
    provisional: boolean;
    droppedGaugeSamples: number;
  };
};

export type MetricsReadError = { type: "INVALID_METRIC_QUERY" };

type PendingGauge = Observation & { value: number; queuedAt: number };

export class MetricsService {
  private buffer: PendingGauge[] = [];
  private dropped = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private work: Promise<void> | undefined;
  private boundary: Promise<void> = Promise.resolve();
  private lastCleanup = 0;

  constructor(
    private readonly deps: Pick<
      Cradle,
      "metricsRepository" | "metricsImport" | "logger"
    >,
  ) {}

  recordGauge(input: Observation): void {
    const observation = validateObservation(input);
    if (
      METRIC_REGISTRY[observation.metric].kind !== "gauge" ||
      observation.value === undefined
    ) {
      throw new Error("Expected a numeric gauge");
    }
    if (this.buffer.some((row) => row.sourceKey === observation.sourceKey))
      return;
    this.buffer.push({
      ...observation,
      value: observation.value,
      queuedAt: Date.now(),
    });
    this.prune(Date.now());
  }

  private prune(now: number): void {
    const retained = this.buffer.filter((row) => row.queuedAt >= now - 60_000);
    this.dropped += this.buffer.length - retained.length;
    this.buffer = retained;
    if (this.buffer.length > 100_000) {
      this.dropped += this.buffer.length - 100_000;
      this.buffer = this.buffer.slice(-100_000);
    }
  }

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.boundary;
    let release: () => void = () => undefined;
    this.boundary = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async flush(now = Date.now()): Promise<void> {
    await this.exclusive(async () => {
      this.prune(now);
      const batch = this.buffer.slice();
      if (batch.length === 0) return;
      await this.deps.metricsRepository.writeGauges(batch, now);
      const committed = new Set(batch.map((row) => row.sourceKey));
      this.buffer = this.buffer.filter((row) => !committed.has(row.sourceKey));
    });
  }

  start(): void {
    if (this.timer !== undefined) return;
    const tick = () => {
      if (this.work !== undefined) return;
      this.work = this.tick()
        .catch(() => {
          this.deps.logger.warn("Metrics collection failed; will retry");
        })
        .finally(() => {
          this.work = undefined;
        });
    };
    this.timer = setInterval(tick, 10_000);
    this.timer.unref();
    tick();
  }

  private async tick(): Promise<void> {
    await this.flush();
    await this.deps.metricsRepository.processBatch();
    await this.deps.metricsImport.importBatch();
    const now = Date.now();
    if (now - this.lastCleanup >= 3_600_000) {
      if (await this.deps.metricsRepository.cleanup(now))
        this.lastCleanup = now;
    }
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.work;
    await this.flush();
    await this.deps.metricsRepository.processBatch();
  }

  async read(
    input: MetricsReadInput,
    now = Date.now(),
  ): Promise<Result<MetricsReadResult, MetricsReadError>> {
    const definition = METRIC_REGISTRY[input.metric];
    const validLabels: readonly string[] = definition?.labels ?? [];
    if (
      !definition ||
      !Number.isSafeInteger(input.from) ||
      !Number.isSafeInteger(input.to) ||
      input.from >= input.to ||
      input.to > now ||
      (input.agentIds?.length ?? 0) > 1000 ||
      !["avg", "max", "last", "sum"].includes(input.aggregation) ||
      (input.groupAggregation !== undefined &&
        !["sum", "avg", "max"].includes(input.groupAggregation)) ||
      input.agentIds?.some(
        (id) =>
          !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
            id,
          ),
      ) ||
      Object.entries(input.labelFilters ?? {}).some(
        ([key, value]) =>
          !validLabels.includes(key) ||
          typeof value !== "string" ||
          value.length > 256,
      ) ||
      (typeof input.groupBy === "object" &&
        !validLabels.includes(input.groupBy.label)) ||
      (definition.kind === "counter" && input.aggregation !== "sum")
    ) {
      return err({ type: "INVALID_METRIC_QUERY" });
    }
    const oldest = TIERS[TIERS.length - 1];
    if (oldest === undefined) return err({ type: "INVALID_METRIC_QUERY" });
    const availableFrom = bucketStart(now - oldest.retentionMs, oldest.seconds);
    if (input.to <= availableFrom) {
      return ok({
        resolutionSeconds: oldest.seconds,
        stepSeconds: oldest.seconds,
        effectiveFrom: availableFrom,
        effectiveTo: availableFrom,
        availableFrom,
        truncated: true,
        groups: [],
        freshness: {
          ...(await this.deps.metricsRepository.freshness()),
          provisional: false,
          droppedGaugeSamples: this.dropped,
        },
      });
    }
    if (
      input.stepSeconds !== undefined &&
      (!Number.isSafeInteger(input.stepSeconds) || input.stepSeconds <= 0)
    )
      return err({ type: "INVALID_METRIC_QUERY" });
    const from = Math.max(input.from, availableFrom);
    const tier =
      TIERS.find((candidate) => {
        const proposedStep = input.stepSeconds ?? candidate.seconds;
        return (
          proposedStep >= candidate.seconds &&
          proposedStep % candidate.seconds === 0 &&
          bucketStart(from, proposedStep) >=
            bucketStart(now - candidate.retentionMs, candidate.seconds)
        );
      }) ?? oldest;
    const step = input.stepSeconds ?? tier.seconds;
    if (
      !Number.isSafeInteger(step) ||
      step < tier.seconds ||
      step % tier.seconds !== 0 ||
      step > 365 * 86400
    )
      return err({ type: "INVALID_METRIC_QUERY" });
    const effectiveFrom = bucketStart(from, step);
    const effectiveTo = Math.ceil(input.to / (step * 1000)) * step * 1000;
    if ((effectiveTo - effectiveFrom) / (step * 1000) > 10_000)
      return err({ type: "INVALID_METRIC_QUERY" });
    return this.exclusive(async () => {
      const pending = this.buffer.slice();
      const { rows, processedKeys } =
        await this.deps.metricsRepository.snapshot(
          {
            ...input,
            from: effectiveFrom,
            to: effectiveTo,
            seconds: tier.seconds,
          },
          pending.map((row) => row.sourceKey),
        );
      const freshness = await this.deps.metricsRepository.freshness();
      const series = new Map<
        string,
        { group: string; buckets: Map<number, BucketAggregate> }
      >();
      const group = (agentId: string | null, labels: Record<string, string>) =>
        input.groupBy === "total"
          ? "total"
          : input.groupBy === "agent"
            ? (agentId ?? "system")
            : `label:${JSON.stringify(labels[input.groupBy.label] ?? null)}`;
      const add = (
        key: string,
        groupKey: string,
        at: number,
        aggregate: BucketAggregate,
      ) => {
        let entry = series.get(key);
        if (entry === undefined) {
          entry = { group: groupKey, buckets: new Map() };
          series.set(key, entry);
        }
        const start = bucketStart(at, step);
        entry.buckets.set(
          start,
          mergeBuckets(entry.buckets.get(start) ?? emptyBucket(), aggregate),
        );
      };
      for (const row of rows)
        add(
          String(row.seriesId),
          group(row.agentId, row.labels),
          row.bucketStart.getTime(),
          storedAggregate(row),
        );
      let provisional = false;
      for (const row of pending) {
        if (
          processedKeys.has(row.sourceKey) ||
          row.metric !== input.metric ||
          row.at < effectiveFrom ||
          row.at >= effectiveTo ||
          row.at > now ||
          (input.agentIds !== undefined &&
            (row.agentId === undefined ||
              !input.agentIds.includes(row.agentId))) ||
          Object.entries(input.labelFilters ?? {}).some(
            ([key, value]) => row.labels[key] !== value,
          )
        )
          continue;
        const existing = rows.find(
          (stored) =>
            stored.agentId === (row.agentId ?? null) &&
            JSON.stringify(
              Object.entries(stored.labels).sort(([a], [b]) =>
                a.localeCompare(b),
              ),
            ) ===
              JSON.stringify(
                Object.entries(row.labels).sort(([a], [b]) =>
                  a.localeCompare(b),
                ),
              ),
        );
        const key = existing
          ? String(existing.seriesId)
          : JSON.stringify([
              row.agentId ?? null,
              Object.entries(row.labels).sort(([a], [b]) => a.localeCompare(b)),
            ]);
        add(
          key,
          group(row.agentId ?? null, row.labels),
          row.at,
          observationBucket(row),
        );
        provisional = true;
      }
      const groups = new Map<
        string,
        Map<number, { values: number[]; aggregate: BucketAggregate }>
      >();
      if (input.groupBy === "total") groups.set("total", new Map());
      if (input.groupBy === "agent")
        for (const id of input.agentIds ?? []) groups.set(id, new Map());
      for (const entry of series.values()) {
        let target = groups.get(entry.group);
        if (target === undefined) {
          target = new Map();
          groups.set(entry.group, target);
        }
        for (const [at, aggregate] of entry.buckets) {
          const item = target.get(at) ?? {
            values: [],
            aggregate: emptyBucket(),
          };
          const value = projectedValue(aggregate, input.aggregation);
          if (value !== null) item.values.push(value);
          item.aggregate = mergeBuckets(item.aggregate, aggregate);
          target.set(at, item);
        }
      }
      if (
        groups.size *
          Math.max(0, (effectiveTo - effectiveFrom) / (step * 1000)) >
        100_000
      )
        return err({ type: "INVALID_METRIC_QUERY" } as const);
      return ok({
        resolutionSeconds: tier.seconds,
        stepSeconds: step,
        effectiveFrom,
        effectiveTo,
        availableFrom,
        truncated: from !== input.from || effectiveFrom < availableFrom,
        groups: [...groups]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, buckets]) => ({
            key,
            ...(typeof input.groupBy === "object"
              ? { labelValue: JSON.parse(key.slice(6)) as string | null }
              : {}),
            points: Array.from(
              {
                length: Math.max(
                  0,
                  (effectiveTo - effectiveFrom) / (step * 1000),
                ),
              },
              (_, index): MetricsPoint => {
                const at = effectiveFrom + index * step * 1000;
                const end = at + step * 1000;
                const item = buckets.get(at);
                const aggregate = item?.aggregate ?? emptyBucket();
                const values = item?.values ?? [];
                const value =
                  values.length === 0
                    ? null
                    : input.groupAggregation === "max"
                      ? Math.max(...values)
                      : values.reduce((sum, next) => sum + next, 0) /
                        (input.groupAggregation === "avg" ? values.length : 1);
                return {
                  at,
                  end,
                  elapsedSeconds: Math.max(0, Math.min(now, end) - at) / 1000,
                  partial: end > now,
                  value,
                  sum: aggregate.sum,
                  min: aggregate.min,
                  max: aggregate.max,
                  lastSourceKey: aggregate.lastSourceKey,
                  lastAt: aggregate.lastAt,
                  lastValue: aggregate.lastValue,
                  sampleCount: aggregate.sampleCount,
                  reportedCount: aggregate.reportedCount,
                  missingCount: aggregate.missingCount,
                  unknownCoverageCount: aggregate.unknownCoverageCount,
                };
              },
            ),
          })),
        freshness: {
          ...freshness,
          provisional,
          droppedGaugeSamples: this.dropped,
        },
      });
    });
  }
}

function storedAggregate(row: StoredMetricBucket): BucketAggregate {
  return { ...row, lastAt: row.lastAt?.getTime() ?? null };
}

function projectedValue(
  bucket: BucketAggregate,
  aggregation: MetricsReadInput["aggregation"],
): number | null {
  if (aggregation === "avg")
    return bucket.sampleCount === 0 || bucket.sum === null
      ? null
      : bucket.sum / bucket.sampleCount;
  if (aggregation === "max") return bucket.max;
  if (aggregation === "last") return bucket.lastValue;
  return bucket.sum;
}
