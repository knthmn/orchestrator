import { Trans, useLingui } from "@lingui/react/macro";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { MetricGraph } from "@/components/monitoring/MetricGraph";
import { metricTitles } from "@/components/monitoring/metricLabels";
import { Page, PageHeader } from "@/components/page/Page";
import { MultiAgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { MultiScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type {
  MonitoringDto,
  MonitoringGroup,
  MonitoringMetric,
  MonitoringQuery,
} from "@/definitions/monitoring.defn";
import { orpc } from "@/lib/orpc";
import { scopeIdsForSlugs, scopeSlugList } from "@/lib/scopeTree";

type Search = {
  range?: "1h" | "24h" | "7d" | "30d" | "custom" | undefined;
  group?: MonitoringGroup | undefined;
  scope?: string[] | undefined;
  agent?: string[] | undefined;
  from?: number | undefined;
  to?: number | undefined;
};
const machines: MonitoringMetric[] = [
  "machine_memory_bytes",
  "machine_cpu_percent",
  "running_machines",
  "container_memory_bytes",
  "host_swap_bytes",
];
const tokens: MonitoringMetric[] = [
  "tokens_output",
  "model_calls",
  "model_errors",
  "model_fallbacks",
  "cost_usd",
];
const quota: MonitoringMetric[] = ["quota_used"];

export function MonitoringPage({
  search,
  change,
}: {
  search: Search;
  change: (search: Search) => void;
}) {
  const { t } = useLingui();
  const [now, setNow] = useState(Date.now);
  const [showArchived, setShowArchived] = useState(false);
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const scopeSlugs = search.scope ?? [];
  const scopeIds = scopeIdsForSlugs(scopeList, scopeSlugs);
  const agentIds = search.agent ?? [];
  const scopesResolved =
    scopeSlugs.length === 0 || (scopes.isSuccess && scopeIds.length > 0);
  const group = search.group ?? "scope";
  const customRange =
    search.from !== undefined &&
    search.to !== undefined &&
    search.to > search.from
      ? { from: search.from, to: search.to }
      : undefined;
  const range =
    search.range === "custom" && customRange === undefined
      ? "24h"
      : (search.range ?? "24h");
  const queryRange =
    range === "custom"
      ? customRange &&
        customRange.to <= now &&
        customRange.to - customRange.from <= 366 * 86400_000
        ? customRange
        : undefined
      : range;
  const query =
    queryRange === undefined
      ? undefined
      : {
          range: queryRange,
          group,
          ...(scopeIds.length === 0 ? {} : { scopeIds }),
          ...(agentIds.length === 0 ? {} : { agentIds }),
        };
  return (
    <Page className="max-w-7xl">
      <PageHeader title={t`Monitoring`} />
      <div className="flex flex-wrap items-center gap-2">
        <DateRangePicker
          required
          label={t`Range`}
          presets={[
            { id: "1h", label: t`1 hour` },
            { id: "24h", label: t`24 hours` },
            { id: "7d", label: t`7 days` },
            { id: "30d", label: t`30 days` },
          ]}
          value={
            range === "custom"
              ? customRange
                ? {
                    kind: "range",
                    from: new Date(customRange.from),
                    to: new Date(customRange.to),
                  }
                : null
              : { kind: "preset", id: range }
          }
          onValueChange={(v) => {
            setNow(Date.now());
            if (v?.kind === "range")
              change({
                ...search,
                range: "custom",
                from: v.from.getTime(),
                to: v.to.getTime(),
              });
            else {
              const id = v?.id;
              change({
                ...search,
                range: id === "1h" || id === "7d" || id === "30d" ? id : "24h",
                from: undefined,
                to: undefined,
              });
            }
          }}
        />
        <SearchableSelect<MonitoringGroup>
          search={false}
          required
          label={t`Group by`}
          variant="filter"
          value={group}
          options={[
            { value: "all", label: t`None` },
            { value: "scope", label: t`Scope` },
            { value: "tag", label: t`Tag` },
            { value: "model", label: t`Model` },
          ]}
          onValueChange={(v) => {
            change({ ...search, group: v });
          }}
        />
        <MultiScopePicker
          scopes={scopeList}
          value={scopeIds}
          onValueChange={(ids) => {
            const slugs = scopeSlugList(scopeList, ids);
            change({ ...search, scope: slugs.length ? slugs : undefined });
          }}
        />
        <MultiAgentPicker
          agents={agents.data?.agents ?? []}
          scopes={scopeList}
          label={t`Agents`}
          value={agentIds}
          showArchived={showArchived}
          onShowArchivedChange={setShowArchived}
          onValueChange={(ids) => {
            change({ ...search, agent: ids.length ? ids : undefined });
          }}
        />
      </div>
      {range === "custom" && queryRange === undefined ? (
        <p role="alert">
          <Trans>Choose a past range of up to one year.</Trans>
        </p>
      ) : null}
      {scopes.isError ? (
        <p role="alert">
          <Trans>Scopes could not be loaded.</Trans>{" "}
          <Button
            variant="outline"
            onClick={() => {
              void scopes.refetch();
            }}
          >
            <Trans>Retry</Trans>
          </Button>
        </p>
      ) : null}
      {!scopesResolved ? (
        <p role="status">
          {scopes.isPending ? t`Loading scope` : t`Scope unavailable`}
        </p>
      ) : query === undefined ? null : (
        <>
          <MetricsSection
            title={t`Machines`}
            metrics={machines}
            query={query}
            note={
              group === "model"
                ? t`Machines are not grouped by model.`
                : undefined
            }
          />
          <MetricsSection title={t`Tokens`} metrics={tokens} query={query} />
          <MetricsSection
            title={t`Plan quota`}
            metrics={quota}
            query={query}
            optional
          />
        </>
      )}
    </Page>
  );
}
function MetricsSection({
  title,
  metrics,
  query,
  note,
  optional = false,
}: {
  title: string;
  metrics: MonitoringMetric[];
  query: Omit<MonitoringQuery, "metric">;
  note?: string | undefined;
  optional?: boolean;
}) {
  const { t, i18n } = useLingui();
  const reads = useQueries({
    queries: metrics.map((metric) =>
      orpc.monitoring.read.queryOptions({ input: { ...query, metric } }),
    ),
  });
  const data = reads.flatMap((read) => (read.data ? [read.data] : []));
  const failed = reads.some((read) => read.isError);
  const pending = reads.some((read) => read.isPending);
  if (
    optional &&
    !pending &&
    !failed &&
    data.every((result) =>
      result.series.every((s) => s.points.every((p) => p.value === null)),
    )
  )
    return null;
  const first = data[0];
  const date = (at: number) => new Date(at).toLocaleString(i18n.locale);
  const start = first ? date(first.effectiveFrom) : "";
  const end = first ? date(first.effectiveTo) : "";
  return (
    <section className="space-y-3 border-t pt-5">
      <h2 className="text-heading">{title}</h2>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {first && first.effectiveTo > first.effectiveFrom ? (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Whole buckets: {start} to {end}.
          </Trans>
        </p>
      ) : null}
      {failed ? (
        <p role="alert">
          <Trans>{title} could not be loaded.</Trans>{" "}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              for (const read of reads) if (read.isError) void read.refetch();
            }}
          >
            <Trans>Retry</Trans>
          </Button>
        </p>
      ) : null}
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        {reads.map((read, index) => {
          const result = read.data;
          if (result === undefined)
            return read.isPending ? (
              <div
                key={metrics[index]}
                className="h-48 rounded-md bg-muted"
                role="status"
              >
                <span className="sr-only">
                  <Trans>Loading graph</Trans>
                </span>
              </div>
            ) : null;
          if (result.metric === "quota_used")
            return result.series
              .filter((s) => s.points.some((p) => p.value !== null))
              .map((s) => (
                <MetricGraph key={s.key} data={{ ...result, series: [s] }} />
              ));
          const companion =
            result.metric === "container_memory_bytes"
              ? "host_swap_bytes"
              : result.metric === "model_errors" && query.group === "all"
                ? "model_fallbacks"
                : undefined;
          if (companion) {
            const other = data.find((d) => d.metric === companion);
            if (other) {
              const pair = compare(
                result,
                other,
                result.metric === "model_errors"
                  ? t`Errors`
                  : t(metricTitles[result.metric]),
                other.metric === "model_fallbacks"
                  ? t`Fallbacks`
                  : t(metricTitles[other.metric]),
              );
              if (pair)
                return (
                  <MetricGraph
                    key={result.metric}
                    data={pair}
                    comparison={
                      result.metric === "container_memory_bytes"
                        ? t`App memory and host swap (system-wide)`
                        : t`Model errors and fallbacks per hour`
                    }
                  />
                );
            }
          }
          const previous =
            result.metric === "host_swap_bytes"
              ? "container_memory_bytes"
              : result.metric === "model_fallbacks" && query.group === "all"
                ? "model_errors"
                : undefined;
          if (
            previous &&
            data.some(
              (d) =>
                d.metric === previous &&
                d.effectiveFrom === result.effectiveFrom &&
                d.effectiveTo === result.effectiveTo &&
                d.stepSeconds === result.stepSeconds,
            )
          )
            return null;
          return (
            <div key={result.metric} className="min-w-0">
              <MetricGraph data={result} />
              {result.system ? (
                <p className="text-xs text-muted-foreground">
                  <Trans>System-wide</Trans>
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function compare(
  first: MonitoringDto,
  second: MonitoringDto,
  firstLabel: string,
  secondLabel: string,
): MonitoringDto | undefined {
  if (
    first.effectiveFrom !== second.effectiveFrom ||
    first.effectiveTo !== second.effectiveTo ||
    first.stepSeconds !== second.stepSeconds
  )
    return undefined;
  return {
    ...first,
    series: [
      ...first.series.map((s) => ({
        ...s,
        key: first.metric,
        name: firstLabel,
      })),
      ...second.series.map((s) => ({
        ...s,
        key: second.metric,
        name: secondLabel,
      })),
    ],
    freshness: {
      ...first.freshness,
      provisional: first.freshness.provisional || second.freshness.provisional,
    },
  };
}
