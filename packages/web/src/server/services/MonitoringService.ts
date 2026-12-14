import { inArray } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  MonitoringDto,
  MonitoringPointDto,
  MonitoringQuery,
  MonitoringSeriesDto,
} from "@/definitions/monitoring.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { bucketStart, TIERS } from "@/server/metrics/buckets";
import {
  readMonitoring,
  type MonitoringRead,
} from "@/server/metrics/readMonitoring";
import { METRIC_REGISTRY } from "@/server/metrics/types";

export type MonitoringError = {
  type: "INVALID_METRIC_QUERY" | "SCOPE_NOT_FOUND" | "AGENT_NOT_FOUND";
};

const systemMetrics = new Set([
  "running_machines",
  "container_memory_bytes",
  "host_swap_bytes",
  "quota_used",
]);

export class MonitoringService {
  constructor(
    private readonly deps: Pick<Cradle, "database" | "metrics" | "runner">,
  ) {}

  async read(
    query: MonitoringQuery,
    now = Date.now(),
  ): Promise<Result<MonitoringDto, MonitoringError>> {
    const days = { "1h": 1 / 24, "24h": 1, "7d": 7, "30d": 30 };
    const range =
      typeof query.range === "string"
        ? { from: now - days[query.range] * 86400_000, to: now }
        : query.range;
    const input = { ...query, ...range };
    const scopeIds = query.scopeIds ?? [];
    const agentIds = query.agentIds ?? [];
    const agentId = agentIds.length === 1 ? agentIds[0] : undefined;
    if (input.to > now) return err({ type: "INVALID_METRIC_QUERY" });
    const system = systemMetrics.has(input.metric);
    const byTag = !system && input.group === "tag";
    const [agents, scopes] = await Promise.all([
      system && agentIds.length === 0
        ? []
        : this.deps.database
            .select({
              id: agentTable.id,
              scopeId: agentTable.scopeId,
              ...(byTag ? { tags: agentTable.tags } : {}),
            })
            .from(agentTable)
            .where(
              agentIds.length === 0
                ? undefined
                : inArray(agentTable.id, agentIds),
            ),
      scopeIds.length === 0 && (system || input.group !== "scope")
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
    if (scopeIds.some((id) => !scopes.some((scope) => scope.id === id)))
      return err({ type: "SCOPE_NOT_FOUND" });
    if (agentIds.some((id) => !agents.some((agent) => agent.id === id)))
      return err({ type: "AGENT_NOT_FOUND" });
    const included =
      scopeIds.length === 0 ? undefined : descendants(scopes, scopeIds);
    const selected = agents.filter(
      (agent) => included === undefined || included.has(agent.scopeId),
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
    const result = await readMonitoring(
      this.deps,
      {
        metric: input.metric,
        from: input.from,
        to: input.to,
        stepSeconds,
        ...(system ? {} : { agentIds: selected.map((agent) => agent.id) }),
        groupBy:
          input.metric === "quota_used"
            ? { label: "connection" }
            : byScope || byTag
              ? "agent"
              : byModel
                ? { label: "model" }
                : "total",
        aggregation: counter
          ? "sum"
          : input.metric === "quota_used"
            ? "last"
            : "avg",
      },
      now,
    );
    if (result.isErr()) return err(result.error);
    const read = result.value;
    let series: MonitoringSeriesDto[];
    let overall: MonitoringPointDto[] | undefined;
    if (byTag) {
      const tags = new Map(selected.map((row) => [row.id, row.tags]));
      const agents = read.groups.map((g) => ({
        tags: tags.get(g.key) ?? [],
        points: g.points.map((p) => displayPoint(p, input.metric)),
      }));
      ({ overall, series } = groupTags(agents, counter));
    } else if (input.metric === "quota_used") {
      series = [];
      for (const connection of read.groups) {
        if (
          !connection.labelValue ||
          !connection.points.some((p) => p.value !== null)
        )
          continue;
        const windows = await readMonitoring(
          this.deps,
          {
            metric: "quota_used",
            from: input.from,
            to: input.to,
            stepSeconds,
            groupBy: { label: "window" },
            labelFilters: { connection: connection.labelValue },
            aggregation: "last",
          },
          now,
        );
        if (windows.isErr()) return err(windows.error);
        for (const window of windows.value.groups) {
          if (
            !window.labelValue ||
            !window.points.some((p) => p.value !== null)
          )
            continue;
          series.push({
            key: JSON.stringify([connection.labelValue, window.labelValue]),
            name: [connection.labelValue, window.labelValue]
              .filter(Boolean)
              .join(" / "),
            kind: "quota",
            points: window.points.map((p) => displayPoint(p, input.metric)),
          });
        }
      }
    } else if (byScope) {
      const scopeByAgent = new Map(
        selected.map((agent) => [agent.id, agent.scopeId]),
      );
      const groups = new Map<string, MonitoringSeriesDto>();
      for (const group of read.groups) {
        const scopeId = scopeByAgent.get(group.key);
        if (scopeId === undefined) continue;
        const points = group.points.map((point) =>
          displayPoint(point, input.metric),
        );
        const existing = groups.get(scopeId);
        if (existing) existing.points = mergePoints([existing.points, points]);
        else
          groups.set(scopeId, {
            key: scopeId,
            name: scopes.find((scope) => scope.id === scopeId)?.name ?? scopeId,
            scopeId,
            scopeSlug: scopes.find((scope) => scope.id === scopeId)?.slug,
            kind: "scope",
            points,
          });
      }
      series = [...groups.values()];
    } else {
      series = read.groups.map((group) => ({
        key: group.key,
        name: byModel ? (group.labelValue ?? "") : "",
        kind: byModel ? "model" : "total",
        points: group.points.map((point) => displayPoint(point, input.metric)),
      }));
    }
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
      series: byTag ? series : limitSeries(series, counter),
    });
  }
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

function displayPoint(
  point: MonitoringRead["groups"][number]["points"][number],
  metric: MonitoringQuery["metric"],
): MonitoringPointDto {
  const counter = METRIC_REGISTRY[metric].kind === "counter";
  const scale =
    metric === "machine_cpu_percent" ? 0.01 : metric === "quota_used" ? 100 : 1;
  const period = metric === "tokens_output" ? 60 : 3600;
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
            ? (point.value * period) / point.elapsedSeconds
            : null
          : point.value * scale,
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
  if (series.length <= 5 || series.some((item) => item.kind === "quota"))
    return series;
  const sorted = [...series].sort(
    (a, b) =>
      score(b.points, counter) - score(a.points, counter) ||
      a.key.localeCompare(b.key),
  );
  return [
    ...sorted.slice(0, 5),
    {
      key: "other",
      name: "",
      kind: "other",
      points: mergePoints(sorted.slice(5).map((item) => item.points)),
    },
  ];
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
  const series: MonitoringSeriesDto[] = ranked.slice(0, 5).map((g) => ({
    key: `tag:${g.tag}`,
    name: g.tag,
    kind: "tag",
    points: g.points,
  }));
  if (ranked.length > 5)
    series.push({
      key: "other",
      name: "",
      kind: "other",
      points: groupPoints(
        new Set(ranked.slice(5).flatMap((g) => [...g.members])),
      ),
    });
  return { series, overall };
}
