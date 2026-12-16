import { Trans, useLingui } from "@lingui/react/macro";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useMatch } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { useAgentKindLabels } from "@/components/agent/agentKindLabels";
import { MetricGraph } from "@/components/monitoring/MetricGraph";
import { metricTitles } from "@/components/monitoring/metricLabels";
import { InlineError } from "@/components/page/ListStates";
import { Page, PageHeader } from "@/components/page/Page";
import { MultiAgentPicker } from "@/components/ui/agent-picker";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { MultiScopePicker } from "@/components/ui/scope-picker";
import {
  MultiSelect,
  SearchableSelect,
} from "@/components/ui/searchable-select";
import { AgentKind } from "@/definitions/agent.defn";
import type {
  MonitoringGroup,
  MonitoringMetric,
  MonitoringQuery,
  MonitoringRange,
} from "@/definitions/monitoring.defn";
import { orpc } from "@/lib/orpc";
import { scopeIdsForSlugs, scopeSlugList } from "@/lib/scopeTree";

import { PlansTab } from "./PlansTab";

export type RangeSearch = {
  range?: "1h" | "24h" | "7d" | "30d" | "custom" | undefined;
  from?: number | undefined;
  to?: number | undefined;
};
export type AgentsSearch = RangeSearch & {
  group?: MonitoringGroup | undefined;
  scope?: string[] | undefined;
  agent?: string[] | undefined;
  tag?: string[] | undefined;
  kind?: AgentKind[] | undefined;
};
const systemMetrics: MonitoringMetric[] = [
  "container_memory_bytes",
  "host_swap_bytes",
  "running_machines",
  "active_agents",
];
const machineMetrics: MonitoringMetric[] = [
  "machine_memory_bytes",
  "machine_cpu_percent",
];
const modelMetrics: MonitoringMetric[] = [
  "tokens_output",
  "tokens_input",
  "model_calls",
  "model_errors",
  "model_fallbacks",
  "cost_usd",
];

export function useRange(
  search: RangeSearch,
  change: (search: RangeSearch) => void,
) {
  const { t } = useLingui();
  const [now, setNow] = useState(Date.now);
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
  const queryRange: MonitoringRange | undefined =
    range === "custom"
      ? customRange &&
        customRange.to <= now &&
        customRange.to - customRange.from <= 366 * 86400_000
        ? customRange
        : undefined
      : range;
  const rangePicker = (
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
            range: "custom",
            from: v.from.getTime(),
            to: v.to.getTime(),
          });
        else {
          const id = v?.id;
          change({
            range: id === "1h" || id === "7d" || id === "30d" ? id : "24h",
            from: undefined,
            to: undefined,
          });
        }
      }}
    />
  );
  const rangeError =
    range === "custom" && queryRange === undefined ? (
      <p role="alert" className="text-sm">
        <Trans>Choose a past range of up to one year.</Trans>
      </p>
    ) : null;
  return { queryRange, rangePicker, rangeError };
}

export function SystemTab({
  search,
  change,
}: {
  search: RangeSearch;
  change: (search: RangeSearch) => void;
}) {
  const { queryRange, rangePicker, rangeError } = useRange(search, change);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">{rangePicker}</div>
      {rangeError}
      {queryRange ? (
        <Graphs
          metrics={systemMetrics}
          query={{ range: queryRange, group: "all" }}
        />
      ) : null}
    </div>
  );
}

export function PlansRangeTab({
  search,
  change,
}: {
  search: RangeSearch;
  change: (search: RangeSearch) => void;
}) {
  const { queryRange, rangePicker, rangeError } = useRange(search, change);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">{rangePicker}</div>
      {rangeError}
      {queryRange ? <PlansTab range={queryRange} /> : null}
    </div>
  );
}

export function MonitoringLayout({ children }: { children: ReactNode }) {
  const { t } = useLingui();
  const agentsMatch = useMatch({
    from: "/_authenticated/monitoring/agents",
    shouldThrow: false,
  });
  const [agentsSearch, setAgentsSearch] = useState<AgentsSearch>({});
  const currentAgentsSearch = agentsMatch?.search;
  if (currentAgentsSearch !== undefined && currentAgentsSearch !== agentsSearch)
    setAgentsSearch(currentAgentsSearch);
  return (
    <Page className="max-w-7xl">
      <PageHeader title={t`Monitoring`} />
      <div className="space-y-6">
        <nav aria-label={t`Monitoring sections`}>
          <ul className="flex gap-4 border-b text-sm">
            {(
              [
                ["/monitoring/system", t`System`],
                ["/monitoring/agents", t`Agents`],
                ["/monitoring/plans", t`Plans`],
              ] as const
            ).map(([to, label]) => (
              <li key={to} className="-mb-px flex">
                <Link
                  to={to}
                  search={to === "/monitoring/agents" ? agentsSearch : {}}
                  activeOptions={{ includeSearch: false }}
                  className="border-b-2 border-transparent px-0.5 pb-2 font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {children}
      </div>
    </Page>
  );
}

export function AgentsTab({
  search,
  change,
}: {
  search: AgentsSearch;
  change: (search: AgentsSearch) => void;
}) {
  const {
    queryRange: range,
    rangePicker,
    rangeError,
  } = useRange(search, (next) => {
    change({ ...search, ...next });
  });
  const { t, i18n } = useLingui();
  const kindLabels = useAgentKindLabels();
  const [showArchived, setShowArchived] = useState(false);
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const agentList = agents.data?.agents ?? [];
  const scopeSlugs = search.scope ?? [];
  const scopeIds = scopeIdsForSlugs(scopeList, scopeSlugs);
  const agentIds = search.agent ?? [];
  const tags = search.tag ?? [];
  const kinds = search.kind ?? [];
  const scopesResolved =
    scopeSlugs.length === 0 || (scopes.isSuccess && scopeIds.length > 0);
  const group = search.group ?? "all";
  const tagCounts = new Map<string, number>();
  for (const agent of agentList)
    for (const tag of agent.tags)
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  const query: Omit<MonitoringQuery, "metric"> | undefined =
    range === undefined
      ? undefined
      : {
          range,
          group,
          ...(scopeIds.length === 0 ? {} : { scopeIds }),
          ...(agentIds.length === 0 ? {} : { agentIds }),
          ...(tags.length === 0 ? {} : { tags }),
          ...(kinds.length === 0 ? {} : { kinds }),
        };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {rangePicker}
        <MultiScopePicker
          scopes={scopeList}
          value={scopeIds}
          onValueChange={(ids) => {
            const slugs = scopeSlugList(scopeList, ids);
            change({ ...search, scope: slugs.length ? slugs : undefined });
          }}
        />
        <MultiSelect
          label={t`Tag`}
          options={Array.from(tagCounts, ([tag, count]) => ({
            value: tag,
            label: tag,
            count,
          })).sort((a, b) => a.label.localeCompare(b.label, i18n.locale))}
          value={tags}
          onValueChange={(values) => {
            change({ ...search, tag: values.length ? values : undefined });
          }}
        />
        <MultiSelect
          label={t`Kind`}
          options={AgentKind.options.map((kind) => ({
            value: kind,
            label: kindLabels[kind].label,
            description: kindLabels[kind].meaning,
          }))}
          value={kinds}
          onValueChange={(values) => {
            const next = values.flatMap((value) => {
              const parsed = AgentKind.safeParse(value);
              return parsed.success ? [parsed.data] : [];
            });
            change({ ...search, kind: next.length ? next : undefined });
          }}
        />
        <MultiAgentPicker
          agents={agentList}
          scopes={scopeList}
          label={t`Agents`}
          value={agentIds}
          showArchived={showArchived}
          onShowArchivedChange={setShowArchived}
          onValueChange={(ids) => {
            change({ ...search, agent: ids.length ? ids : undefined });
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
            { value: "kind", label: t`Kind` },
            { value: "model", label: t`Model` },
          ]}
          onValueChange={(v) => {
            change({ ...search, group: v === "all" ? undefined : v });
          }}
        />
      </div>
      {rangeError}
      {scopes.isError ? (
        <InlineError
          message={t`Scopes could not be loaded.`}
          onRetry={() => void scopes.refetch()}
          isRetrying={scopes.isFetching}
        />
      ) : null}
      {!scopesResolved ? (
        <p role="status" className="text-sm text-muted-foreground">
          {scopes.isPending ? t`Loading scope` : t`Scope unavailable`}
        </p>
      ) : query === undefined ? null : (
        <>
          <section className="space-y-4">
            <h2 className="text-heading">
              <Trans>Machines</Trans>
            </h2>
            {group === "model" ? (
              <p className="text-xs text-muted-foreground">
                <Trans>Machines are not grouped by model.</Trans>
              </p>
            ) : null}
            <Graphs metrics={machineMetrics} query={query} />
          </section>
          <section className="space-y-4 border-t pt-5">
            <h2 className="text-heading">
              <Trans>Models</Trans>
            </h2>
            <Graphs metrics={modelMetrics} query={query} />
          </section>
        </>
      )}
    </div>
  );
}

function Graphs({
  metrics,
  query,
}: {
  metrics: MonitoringMetric[];
  query: Omit<MonitoringQuery, "metric">;
}) {
  const { t } = useLingui();
  const reads = useQueries({
    queries: metrics.map((metric) =>
      orpc.monitoring.read.queryOptions({ input: { ...query, metric } }),
    ),
  });
  const failed = reads.filter((read) => read.isError);
  return (
    <>
      {failed.length > 0 ? (
        <InlineError
          message={t`Some graphs could not be loaded.`}
          onRetry={() => {
            for (const read of failed) void read.refetch();
          }}
          isRetrying={failed.some((read) => read.isFetching)}
        />
      ) : null}
      <div className="grid gap-x-8 gap-y-8 md:grid-cols-2">
        {reads.map((read, index) => {
          const metric = metrics[index];
          if (metric === undefined) return null;
          const data = read.data;
          if (data === undefined)
            return read.isPending ? (
              <div key={metric} className="space-y-2" role="status">
                <div className="font-medium">{t(metricTitles[metric])}</div>
                <div className="h-40 rounded-md bg-muted" />
                <span className="sr-only">
                  <Trans>Loading graph</Trans>
                </span>
              </div>
            ) : null;
          return <MetricGraph key={metric} data={data} />;
        })}
      </div>
    </>
  );
}
