import { inArray } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  MonitoringDto,
  MonitoringPlansDto,
  MonitoringPlansQuery,
  MonitoringPointDto,
  MonitoringQuery,
  MonitoringRange,
  MonitoringSeriesDto,
} from "@/definitions/monitoring.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { modelConnectionTable } from "@/server/database/models.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { bucketStart, TIERS } from "@/server/metrics/buckets";
import {
  readMonitoring,
  type MonitoringRead,
} from "@/server/metrics/readMonitoring";
import { METRIC_REGISTRY, type MetricName } from "@/server/metrics/types";

export type MonitoringError = {
  type: "INVALID_METRIC_QUERY" | "SCOPE_NOT_FOUND" | "AGENT_NOT_FOUND";
};

type PlansError = { type: "INVALID_METRIC_QUERY" };

const systemMetrics = new Set([
  "running_machines",
  "active_agents",
  "container_memory_bytes",
  "host_swap_bytes",
]);
const machineMetrics = new Set(["machine_memory_bytes", "machine_cpu_percent"]);
const sources: Partial<Record<MonitoringQuery["metric"], MetricName[]>> = {
  tokens_input: ["tokens_input", "tokens_cache_read", "tokens_cache_write"],
};
const MAX_SERIES = 8;
const OTHER_SHARE = 0.1;

export function resolveRange(range: MonitoringRange, now: number) {
  const days = { "1h": 1 / 24, "24h": 1, "7d": 7, "30d": 30 };
  return typeof range === "string"
    ? { from: now - days[range] * 86400_000, to: now }
    : range;
}

export class MonitoringService {
  constructor(
    private readonly deps: Pick<Cradle, "database" | "metrics" | "runner">,
  ) {}

  plans(
    query: MonitoringPlansQuery,
    now = Date.now(),
  ): Promise<Result<MonitoringPlansDto, PlansError>> {
    return readPlans(this.deps, query, now);
  }

  async read(
    query: MonitoringQuery,
    now = Date.now(),
  ): Promise<Result<MonitoringDto, MonitoringError>> {
    const input = { ...query, ...resolveRange(query.range, now) };
    const scopeIds = query.scopeIds ?? [];
    const agentIds = query.agentIds ?? [];
    const agentId = agentIds.length === 1 ? agentIds[0] : undefined;
    if (input.to > now) return err({ type: "INVALID_METRIC_QUERY" });
    const system = systemMetrics.has(input.metric);
    const byTag = !system && input.group === "tag";
    const byKind = !system && input.group === "kind";
    const tagFilter = system ? [] : (query.tags ?? []);
    const kindFilter = system ? [] : (query.kinds ?? []);
    const [agents, scopes] = await Promise.all([
      system
        ? []
        : this.deps.database
            .select({
              id: agentTable.id,
              scopeId: agentTable.scopeId,
              tags: agentTable.tags,
              kind: agentTable.kind,
            })
            .from(agentTable)
            .where(
              agentIds.length === 0
                ? undefined
                : inArray(agentTable.id, agentIds),
            ),
      system || (scopeIds.length === 0 && input.group !== "scope")
        ? []
        : this.deps.database
            .select({
              id: scopeTable.id,
              name: scopeTable.name,
              slug: scopeTable.slug,
              parentId: scopeTable.parentId,
            })
            .from(scopeTable),
    ]);
    if (
      !system &&
      scopeIds.some((id) => !scopes.some((scope) => scope.id === id))
    )
      return err({ type: "SCOPE_NOT_FOUND" });
    if (
      !system &&
      agentIds.some((id) => !agents.some((agent) => agent.id === id))
    )
      return err({ type: "AGENT_NOT_FOUND" });
    const included =
      scopeIds.length === 0 ? undefined : descendants(scopes, scopeIds);
    const selected = agents.filter(
      (agent) =>
        (included === undefined || included.has(agent.scopeId)) &&
        (tagFilter.length === 0 ||
          tagFilter.some((tag) => agent.tags.includes(tag))) &&
        (kindFilter.length === 0 || kindFilter.includes(agent.kind)),
    );
    const stepSeconds =
      input.stepSeconds ?? monitoringStep(input.from, input.to, now);
    const detail =
      query.range === "1h" &&
      agentId !== undefined &&
      ["machine_memory_bytes", "machine_cpu_percent"].includes(input.metric) &&
      stepSeconds === 10;
    if (
      stepSeconds > 365 * 86400 ||
      Math.ceil((input.to - input.from) / (stepSeconds * 1000)) >
        (detail ? 360 : 300)
    )
      return err({ type: "INVALID_METRIC_QUERY" });
    const counter = METRIC_REGISTRY[input.metric].kind === "counter";
    const byScope = !system && input.group === "scope";
    const byModel = counter && input.group === "model";
    const names = sources[input.metric] ?? [input.metric];
    const reads = await Promise.all(
      names.map((metric) =>
        readMonitoring(
          this.deps,
          {
            metric,
            from: input.from,
            to: input.to,
            stepSeconds,
            ...(system ? {} : { agentIds: selected.map((agent) => agent.id) }),
            groupBy:
              byScope || byTag || byKind
                ? "agent"
                : byModel
                  ? { label: "model" }
                  : "total",
            aggregation: counter ? "sum" : "avg",
          },
          now,
        ),
      ),
    );
    const heartbeat = await readMonitoring(
      this.deps,
      {
        metric: "running_machines",
        from: input.from,
        to: input.to,
        stepSeconds,
        groupBy: "total",
        aggregation: "avg",
      },
      now,
    );
    const failed = [...reads, heartbeat].find((r) => r.isErr());
    if (failed?.isErr()) return err(failed.error);
    const values = reads.flatMap((r) => (r.isOk() ? [r.value] : []));
    const first = values[0];
    if (first === undefined || heartbeat.isErr())
      return err({ type: "INVALID_METRIC_QUERY" });
    const read: MonitoringRead = { ...first, groups: mergeGroups(values) };
    const cachedShare =
      input.metric === "tokens_input" ? share(values, 1) : undefined;
    let series: MonitoringSeriesDto[];
    let overall: MonitoringPointDto[] | undefined;
    if (byTag) {
      const tags = new Map(selected.map((row) => [row.id, row.tags]));
      const agents = read.groups.map((g) => ({
        tags: tags.get(g.key) ?? [],
        points: g.points.map((p) => displayPoint(p, input.metric)),
      }));
      ({ overall, series } = groupTags(agents, counter));
    } else if (byScope || byKind) {
      const agentById = new Map(selected.map((agent) => [agent.id, agent]));
      const groups = new Map<string, MonitoringSeriesDto>();
      for (const group of read.groups) {
        const agent = agentById.get(group.key);
        if (agent === undefined) continue;
        const key: string = byScope ? agent.scopeId : agent.kind;
        const points = group.points.map((point) =>
          displayPoint(point, input.metric),
        );
        const existing = groups.get(key);
        if (existing) existing.points = mergePoints([existing.points, points]);
        else {
          const scope = byScope
            ? scopes.find((item) => item.id === key)
            : undefined;
          groups.set(key, {
            key,
            name: scope?.name ?? key,
            kind: byScope ? "scope" : "kind",
            ...(scope ? { scopeId: scope.id, scopeSlug: scope.slug } : {}),
            points,
          });
        }
      }
      series = limitSeries(withData([...groups.values()]), counter);
    } else {
      series = limitSeries(
        withData(
          read.groups.map((group) => ({
            key: group.key,
            name: byModel ? (group.labelValue ?? "") : "",
            kind: byModel ? "model" : "total",
            points: group.points.map((point) =>
              displayPoint(point, input.metric),
            ),
          })),
        ),
        counter,
      );
    }
    const recorded = recordedBuckets(
      heartbeat.value.groups[0]?.points ?? [],
      stepSeconds,
      now,
    );
    const single = machineMetrics.has(input.metric) && selected.length === 1;
    const unfilled = overall ?? mergePoints(series.map((s) => s.points));
    const bands = emptyBands(unfilled, recorded, single, now);
    if (!system) {
      series = series.map((s) => ({
        ...s,
        points: fillRecorded(s.points, recorded, now),
      }));
      if (overall) overall = fillRecorded(overall, recorded, now);
    }
    const totals = overall ?? mergePoints(series.map((s) => s.points));
    const peakSource =
      !counter && (system || single) && read.groups.length === 1
        ? read.groups[0]?.points.map((p) =>
            p.max === null ? null : displayValue(p.max, input.metric),
          )
        : undefined;
    const live =
      detail && agentId !== undefined && selected.some((a) => a.id === agentId)
        ? this.deps.runner.status(agentId)
        : undefined;
    const measured =
      live?.state === "on" &&
      live.sampledAt !== undefined &&
      live.sampledAt >= now - 15000 &&
      live.sampledAt <= now
        ? input.metric === "machine_memory_bytes"
          ? live.memoryUsedBytes
          : live.cpuPercent === undefined
            ? undefined
            : live.cpuPercent / 100
        : undefined;
    return ok({
      ...readMetadata(read),
      ...(live
        ? { machineOff: live.state === "off", current: measured ?? null }
        : {}),
      metric: input.metric,
      system,
      overlapping: byTag,
      ...(overall === undefined ? {} : { overall }),
      series,
      bands,
      peak: peakOf(totals, peakSource),
      ...(cachedShare === undefined ? {} : { cachedShare }),
    });
  }
}

export async function readPlans(
  deps: Pick<Cradle, "database" | "metrics">,
  query: MonitoringPlansQuery,
  now: number,
): Promise<Result<MonitoringPlansDto, PlansError>> {
  const { from, to } = resolveRange(query.range, now);
  if (to > now) return err({ type: "INVALID_METRIC_QUERY" });
  const stepSeconds = monitoringStep(from, to, now);
  const read = (labelFilters: Record<string, string>, label: string) =>
    deps.metrics.read(
      {
        metric: "quota_used",
        from,
        to,
        stepSeconds,
        labelFilters,
        groupBy: { label },
        aggregation: "last",
      },
      now,
    );
  const connections = await read({}, "connection");
  if (connections.isErr()) return err(connections.error);
  const names = new Map(
    (
      await deps.database
        .select({
          id: modelConnectionTable.id,
          name: modelConnectionTable.name,
        })
        .from(modelConnectionTable)
    ).map((row) => [row.id as string, row.name]),
  );
  const plans: MonitoringPlansDto["plans"] = [];
  for (const connection of connections.value.groups) {
    const connectionId = connection.labelValue;
    if (!connectionId || !connection.points.some((p) => p.value !== null))
      continue;
    const windows = await read({ connection: connectionId }, "window");
    if (windows.isErr()) return err(windows.error);
    plans.push({
      connectionId,
      name: names.get(connectionId) ?? null,
      windows: windows.value.groups.flatMap((window) =>
        window.labelValue && window.points.some((p) => p.value !== null)
          ? [planWindow(window.labelValue, window.points, now)]
          : [],
      ),
    });
  }
  const first = connections.value;
  return ok({
    now,
    effectiveFrom: first.effectiveFrom,
    effectiveTo: first.effectiveTo,
    stepSeconds: first.stepSeconds,
    plans: plans
      .filter((plan) => plan.windows.length > 0)
      .sort((a, b) =>
        (a.name ?? a.connectionId).localeCompare(b.name ?? b.connectionId),
      ),
  });
}

export function windowDuration(id: string): number | null {
  const match =
    /^(\d+(?:\.\d+)?)([mhd])(?::|$)/.exec(id) ??
    /:(\d+(?:\.\d+)?)([mhd])$/.exec(id);
  if (!match) return null;
  const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[
    match[2] as "m" | "h" | "d"
  ];
  return Number(match[1]) * unit;
}

export function planWindow(
  id: string,
  points: {
    at: number;
    value: number | null;
    lastAt: number | null;
    lastSourceKey: string | null;
  }[],
  now: number,
): MonitoringPlansDto["plans"][number]["windows"][number] {
  const duration = windowDuration(id);
  const runs: { start: number; reset: number; used: number; last: number }[] =
    [];
  const tolerance = Math.max(60_000, 0.01 * (duration ?? 0));
  const out = points.map((point) => {
    if (point.value === null)
      return { at: point.at, used: null, utilization: null };
    const reset = Number(point.lastSourceKey?.split("|", 3)[1] ?? 0);
    const at = point.lastAt ?? point.at;
    if (duration === null || !Number.isFinite(reset) || reset <= 0)
      return { at: point.at, used: point.value, utilization: null };
    const run = runs.find((r) => Math.abs(r.reset - reset) <= tolerance);
    if (run === undefined)
      runs.push({
        start: reset - duration,
        reset,
        used: point.value,
        last: at,
      });
    else
      Object.assign(run, {
        start: reset - duration,
        reset,
        used: point.value,
        last: at,
      });
    const start = reset - duration;
    const elapsed = at - start;
    const utilization =
      elapsed < Math.max(3_600_000, 0.05 * duration) || elapsed > duration
        ? null
        : Math.min(2, point.value / (elapsed / duration));
    return { at: point.at, used: point.value, utilization };
  });
  return {
    id,
    durationMs: duration,
    points: out,
    runs: runs
      .filter((run) => run.start <= now)
      .sort((a, b) => a.start - b.start),
  };
}

export function monitoringStep(from: number, to: number, now: number): number {
  for (const tier of TIERS) {
    const step = Math.max(
      tier.seconds,
      Math.ceil((to - from) / 1000 / 300 / tier.seconds) * tier.seconds,
    );
    if (
      bucketStart(from, step) >=
      bucketStart(now - tier.retentionMs, tier.seconds)
    )
      return step;
  }
  return Math.max(3600, Math.ceil((to - from) / 1000 / 300 / 3600) * 3600);
}

function descendants(
  scopes: { id: string; parentId: string | null }[],
  roots: readonly string[],
): Set<string> {
  const found = new Set(roots);
  for (let changed = true; changed;) {
    changed = false;
    for (const scope of scopes)
      if (
        scope.parentId !== null &&
        found.has(scope.parentId) &&
        !found.has(scope.id)
      ) {
        found.add(scope.id);
        changed = true;
      }
  }
  return found;
}

function readMetadata(read: MonitoringRead) {
  return {
    resolutionSeconds: read.resolutionSeconds,
    stepSeconds: read.stepSeconds,
    effectiveFrom: read.effectiveFrom,
    effectiveTo: read.effectiveTo,
    availableFrom: read.availableFrom,
    truncated: read.truncated,
    freshness: read.freshness,
  };
}

function displayValue(value: number, metric: MonitoringQuery["metric"]) {
  return metric === "machine_cpu_percent" ? value * 0.01 : value;
}

function displayPoint(
  point: MonitoringRead["groups"][number]["points"][number],
  metric: MonitoringQuery["metric"],
): MonitoringPointDto {
  const counter = METRIC_REGISTRY[metric].kind === "counter";
  return {
    at: point.at,
    end: point.end,
    elapsedSeconds: point.elapsedSeconds,
    partial: point.partial,
    value:
      point.value === null
        ? null
        : counter
          ? point.elapsedSeconds > 0
            ? (point.value * 3600) / point.elapsedSeconds
            : null
          : displayValue(point.value, metric),
    amount: counter ? point.value : null,
    reportedCount: point.reportedCount,
    missingCount: point.missingCount,
    unknownCoverageCount: point.unknownCoverageCount,
  };
}

export function mergePoints(
  series: MonitoringPointDto[][],
): MonitoringPointDto[] {
  const template = series[0] ?? [];
  return template.map((point, index) => {
    const values = series
      .map((points) => points[index])
      .filter((item) => item !== undefined);
    const sum = (key: "value" | "amount") =>
      values.every((item) => item[key] === null)
        ? null
        : values.reduce((total, item) => total + (item[key] ?? 0), 0);
    return {
      ...point,
      value: sum("value"),
      amount: sum("amount"),
      partial: values.some((item) => item.partial),
      reportedCount: values.reduce(
        (total, item) => total + item.reportedCount,
        0,
      ),
      missingCount: values.reduce(
        (total, item) => total + item.missingCount,
        0,
      ),
      unknownCoverageCount: values.reduce(
        (total, item) => total + item.unknownCoverageCount,
        0,
      ),
    };
  });
}

function limitSeries(
  series: MonitoringSeriesDto[],
  counter: boolean,
): MonitoringSeriesDto[] {
  const sorted = [...series].sort(
    (a, b) =>
      score(b.points, counter) - score(a.points, counter) ||
      a.key.localeCompare(b.key),
  );
  const shown = visibleCount(sorted.map((item) => score(item.points, counter)));
  if (shown >= sorted.length) return sorted;
  const rest = sorted.slice(shown);
  return [
    ...sorted.slice(0, shown),
    {
      key: "other",
      name: "",
      kind: "other",
      count: rest.length,
      points: mergePoints(rest.map((item) => item.points)),
    },
  ];
}

export function visibleCount(scores: number[]): number {
  const total = scores.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return Math.min(scores.length, MAX_SERIES);
  let rest = total;
  let shown = 0;
  while (
    shown < scores.length &&
    shown < MAX_SERIES &&
    rest > OTHER_SHARE * total
  ) {
    rest -= scores[shown] ?? 0;
    shown++;
  }
  return scores.length - shown === 1 && shown < MAX_SERIES
    ? scores.length
    : shown;
}

function score(points: MonitoringPointDto[], counter: boolean): number {
  return points.reduce(
    (sum, point) => sum + ((counter ? point.amount : point.value) ?? 0),
    0,
  );
}

export function groupTags(
  agents: { tags: string[]; points: MonitoringPointDto[] }[],
  counter: boolean,
) {
  const overall = mergePoints(agents.map((a) => a.points));
  const memberships = new Map<string, Set<number>>();
  for (const [i, agent] of agents.entries())
    for (const tag of agent.tags.length ? agent.tags : [""]) {
      const ids = memberships.get(tag) ?? new Set<number>();
      ids.add(i);
      memberships.set(tag, ids);
    }
  const groupPoints = (members: Set<number>) =>
    mergePoints(
      [...members].flatMap((i) => (agents[i] ? [agents[i].points] : [])),
    );
  const ranked = [...memberships]
    .map(([tag, members]) => ({
      tag,
      members,
      points: groupPoints(members),
    }))
    .sort(
      (a, b) =>
        score(b.points, counter) - score(a.points, counter) ||
        a.tag.localeCompare(b.tag),
    );
  const shown = visibleCount(ranked.map((g) => score(g.points, counter)));
  const series: MonitoringSeriesDto[] = ranked.slice(0, shown).map((g) => ({
    key: `tag:${g.tag}`,
    name: g.tag,
    kind: "tag",
    points: g.points,
  }));
  if (ranked.length > shown)
    series.push({
      key: "other",
      name: "",
      kind: "other",
      count: ranked.length - shown,
      points: groupPoints(
        new Set(ranked.slice(shown).flatMap((g) => [...g.members])),
      ),
    });
  return { series, overall };
}

function mergeGroups(reads: MonitoringRead[]): MonitoringRead["groups"] {
  const groups = new Map<string, MonitoringRead["groups"][number]>();
  for (const [index, read] of reads.entries())
    for (const group of read.groups) {
      const existing = groups.get(group.key);
      if (existing === undefined) {
        groups.set(group.key, {
          ...group,
          points: group.points.map((p) =>
            index === 0
              ? { ...p }
              : {
                  ...p,
                  reportedCount: 0,
                  missingCount: 0,
                  unknownCoverageCount: 0,
                },
          ),
        });
        continue;
      }
      existing.points = existing.points.map((p, index) => {
        const next = group.points[index];
        if (next === undefined) return p;
        return {
          ...p,
          value:
            p.value === null && next.value === null
              ? null
              : (p.value ?? 0) + (next.value ?? 0),
        };
      });
    }
  return [...groups.values()];
}

function share(reads: MonitoringRead[], part: number): number | null {
  const sums = reads.map((read) =>
    read.groups.reduce(
      (sum, group) =>
        sum + group.points.reduce((s, p) => s + (p.value ?? 0), 0),
      0,
    ),
  );
  const total = sums.reduce((sum, value) => sum + value, 0);
  return total > 0 ? (sums[part] ?? 0) / total : null;
}

function fillRecorded(
  points: MonitoringPointDto[],
  recorded: boolean[],
  now: number,
): MonitoringPointDto[] {
  return points.map((point, index) =>
    point.value === null && recorded[index] && point.at <= now
      ? {
          ...point,
          value: 0,
          amount:
            point.amount === null && point.elapsedSeconds > 0
              ? 0
              : point.amount,
        }
      : point,
  );
}

export function emptyBands(
  points: MonitoringPointDto[],
  recorded: boolean[],
  single: boolean,
  now: number,
): MonitoringDto["bands"] {
  const bands: MonitoringDto["bands"] = [];
  for (const [index, point] of points.entries()) {
    if (point.value !== null || point.end > now) continue;
    const kind = !recorded[index] ? "not_recorded" : single ? "off" : undefined;
    if (kind === undefined) continue;
    const last = bands.at(-1);
    if (last?.kind === kind && last.to === point.at) last.to = point.end;
    else bands.push({ kind, from: point.at, to: point.end });
  }
  return bands;
}

export function peakOf(
  totals: MonitoringPointDto[],
  max: (number | null)[] | undefined,
): MonitoringDto["peak"] {
  let peak: MonitoringDto["peak"] = null;
  let low = Infinity;
  for (const [index, point] of totals.entries()) {
    if (point.value === null) continue;
    const value = Math.max(point.value, max?.[index] ?? point.value);
    low = Math.min(low, point.value);
    if (peak === null || value > peak.value) peak = { at: point.at, value };
  }
  if (peak === null || peak.value <= 0 || peak.value - low < 0.02 * peak.value)
    return null;
  return peak;
}

function withData(series: MonitoringSeriesDto[]): MonitoringSeriesDto[] {
  const found = series.filter((s) =>
    s.points.some(
      (p) => p.value !== null || p.missingCount + p.unknownCoverageCount > 0,
    ),
  );
  return found.length > 0 ? found : series.slice(0, 1);
}

function recordedBuckets(
  points: { at: number; end: number; value: number | null }[],
  stepSeconds: number,
  now: number,
): boolean[] {
  const raw = points.map((p) => p.value !== null);
  return raw.map((value, index) => {
    if (value) return true;
    if ((points[index]?.end ?? 0) > now) return false;
    return (
      stepSeconds < 60 && (raw[index - 1] ?? false) && (raw[index + 1] ?? false)
    );
  });
}
