import { and, count, eq, inArray, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import { metricSeriesTable } from "@/server/database/metrics.schema";
import { bucketStart, TIERS } from "@/server/metrics/buckets";
import type {
  MetricsPoint,
  MetricsReadInput,
  MetricsReadResult,
  MetricsReadError,
} from "@/server/services/MetricsService";

type Point = Pick<
  MetricsPoint,
  | "at"
  | "end"
  | "elapsedSeconds"
  | "partial"
  | "value"
  | "max"
  | "reportedCount"
  | "missingCount"
  | "unknownCoverageCount"
>;
type Group = { key: string; labelValue?: string | null; points: Point[] };
export type MonitoringRead = Omit<MetricsReadResult, "groups"> & {
  groups: Group[];
};
type Query = MetricsReadInput & { stepSeconds: number };
const rowBudget = 95_000;
function bounds(input: Query, now: number) {
  const first = bucketStart(input.from, input.stepSeconds);
  const end =
    Math.ceil(input.to / (input.stepSeconds * 1000)) * input.stepSeconds * 1000;
  const tier = TIERS.find(
    (t) =>
      input.stepSeconds % t.seconds === 0 &&
      first >= bucketStart(now - t.retentionMs, t.seconds),
  );
  return {
    first,
    end,
    rowsPerSeries: Math.ceil((end - first) / ((tier?.seconds ?? 3600) * 1000)),
    pointCount: (end - first) / (input.stepSeconds * 1000),
  };
}
function slices(input: Query, series: number, now: number): Query[] {
  const { first, pointCount, rowsPerSeries } = bounds(input, now);
  if (series * rowsPerSeries <= rowBudget || pointCount <= 1) return [input];
  const middle = first + Math.floor(pointCount / 2) * input.stepSeconds * 1000;
  return [
    ...slices({ ...input, to: middle }, series, now),
    ...slices({ ...input, from: middle }, series, now),
  ];
}
export async function readMonitoring(
  deps: Pick<Cradle, "metrics" | "database">,
  input: Query,
  now: number,
): Promise<Result<MonitoringRead, MetricsReadError>> {
  try {
    return await readPartitions(deps, input, now);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Metric query exceeds the internal row limit"
    )
      return err({ type: "INVALID_METRIC_QUERY" });
    throw error;
  }
}
async function readPartitions(
  deps: Pick<Cradle, "metrics" | "database">,
  input: Query,
  now: number,
): Promise<Result<MonitoringRead, MetricsReadError>> {
  const ids = input.agentIds;
  if ((!ids && input.metric !== "quota_used") || ids?.length === 0)
    return deps.metrics.read(input, now);
  const counts = await deps.database
    .select({ agentId: metricSeriesTable.agentId, n: count() })
    .from(metricSeriesTable)
    .where(
      and(
        eq(metricSeriesTable.metric, input.metric),
        ids && ids.length <= 1000
          ? inArray(metricSeriesTable.agentId, ids)
          : undefined,
        ...Object.entries(input.labelFilters ?? {}).map(
          ([key, value]) =>
            sql`${metricSeriesTable.labels}->>${key} = ${value}`,
        ),
      ),
    )
    .groupBy(metricSeriesTable.agentId);
  const seriesCounts = new Map(counts.map((r) => [r.agentId, r.n]));
  const { pointCount, rowsPerSeries } = bounds(input, now);
  const partitions: Query[] = [];
  let batch: string[] = [];
  let size = 0;
  const flush = () => {
    partitions.push(...slices({ ...input, agentIds: batch }, size, now));
    batch = [];
    size = 0;
  };
  for (const id of ids ?? []) {
    const n = seriesCounts.get(id) ?? 1;
    if (
      batch.length &&
      (batch.length >= 1000 ||
        (size + n) * rowsPerSeries > rowBudget ||
        (batch.length + 1) * pointCount > rowBudget)
    )
      flush();
    batch.push(id);
    size += n;
  }
  if (ids) flush();
  else partitions.push(...slices(input, seriesCounts.get(null) ?? 1, now));
  if (partitions.length === 1) return deps.metrics.read(input, now);
  const groups = new Map<
    string,
    { labelValue?: string | null; points: Map<number, Point> }
  >();
  let result: MonitoringRead | undefined;
  for (const partition of partitions) {
    const response = await deps.metrics.read(partition, now);
    if (response.isErr()) return err(response.error);
    const read = response.value;
    if (!result) result = { ...read, groups: [] };
    else {
      result.effectiveFrom = Math.min(result.effectiveFrom, read.effectiveFrom);
      result.effectiveTo = Math.max(result.effectiveTo, read.effectiveTo);
      result.resolutionSeconds = Math.max(
        result.resolutionSeconds,
        read.resolutionSeconds,
      );
      result.truncated ||= read.truncated;
      result.freshness.provisional ||= read.freshness.provisional;
      result.freshness.importPending ||= read.freshness.importPending;
      result.freshness.droppedGaugeSamples = Math.max(
        result.freshness.droppedGaugeSamples,
        read.freshness.droppedGaugeSamples,
      );
      result.freshness.pendingSources = Math.max(
        result.freshness.pendingSources,
        read.freshness.pendingSources,
      );
      const oldest = read.freshness.oldestPendingAt;
      if (
        oldest &&
        (!result.freshness.oldestPendingAt ||
          oldest < result.freshness.oldestPendingAt)
      )
        result.freshness.oldestPendingAt = oldest;
    }
    for (const group of read.groups) {
      const entry = groups.get(group.key) ?? {
        ...(group.labelValue === undefined
          ? {}
          : { labelValue: group.labelValue }),
        points: new Map<number, Point>(),
      };
      for (const p of group.points) {
        if (p.value === null && !p.missingCount && !p.unknownCoverageCount)
          continue;
        const prior = entry.points.get(p.at);
        if (!prior) {
          entry.points.set(p.at, { ...p });
          continue;
        }
        if (p.value !== null) prior.value = (prior.value ?? 0) + p.value;
        if (p.max !== null)
          prior.max = prior.max === null ? p.max : Math.max(prior.max, p.max);
        prior.reportedCount += p.reportedCount;
        prior.missingCount += p.missingCount;
        prior.unknownCoverageCount += p.unknownCoverageCount;
      }
      if (entry.points.size || input.groupBy === "total")
        groups.set(group.key, entry);
    }
  }
  if (!result) return err({ type: "INVALID_METRIC_QUERY" });
  const step = input.stepSeconds * 1000;
  const times = Array.from(
    { length: Math.ceil((result.effectiveTo - result.effectiveFrom) / step) },
    (_, i) => result.effectiveFrom + i * step,
  );
  result.stepSeconds = input.stepSeconds;
  result.groups = [...groups].map(([key, { points, ...label }]) => ({
    key,
    ...label,
    points: times.map(
      (at) =>
        points.get(at) ?? {
          at,
          end: at + step,
          elapsedSeconds: Math.max(0, Math.min(at + step, now) - at) / 1000,
          partial: at + step > now,
          value: null,
          max: null,
          reportedCount: 0,
          missingCount: 0,
          unknownCoverageCount: 0,
        },
    ),
  }));
  return ok(result);
}
