import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangleIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useAttention } from "@/components/agent-attention/useAttention";
import { useAgentKindLabels } from "@/components/agent/agentKindLabels";
import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { Page, PageHeader } from "@/components/page/Page";
import { useStableOrder } from "@/components/page/useStableOrder";
import { Button } from "@/components/ui/button";
import {
  DateRangePicker,
  type DateRangeValue,
} from "@/components/ui/date-range-picker";
import { ScopePicker } from "@/components/ui/scope-picker";
import {
  MultiSelect,
  SearchableSelect,
} from "@/components/ui/searchable-select";
import { AgentKind, type AgentShow } from "@/definitions/agent.defn";
import { usePoolNames } from "@/hooks/usePoolNames";
import { orpc } from "@/lib/orpc";

import type { AnalyticsSelections } from "./agentAnalyticsFilters";
import {
  agentRows,
  type AgentRow,
  type AgentSort,
  filterRows,
  nextSort,
  sortRows,
} from "./agentRows";
import { type AgentStateFilter, lastRunBounds } from "./agentsSearch";
import { AgentTable } from "./AgentTable";

const PAGE_SIZE = 25;
const getId = (row: AgentRow) => row.agent.id;

export type AgentsSearch = AnalyticsSelections & {
  query: string;
  scope: string | undefined;
  show: AgentShow;
  sort: AgentSort | undefined;
  states: AgentStateFilter[];
  lastRun: DateRangeValue | null;
  page: number;
};

export function AgentsPage({
  search,
  onSearch,
  onCreate,
}: {
  search: AgentsSearch;
  onSearch: (search: AgentsSearch) => void;
  onCreate: () => void;
}) {
  const { t, i18n } = useLingui();
  const kindLabels = useAgentKindLabels();
  const tableRef = useRef<HTMLTableElement>(null);
  const list = useQuery({
    ...orpc.agents.list.queryOptions(),
    refetchInterval: 5_000,
  });
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const attention = useAttention();
  const { poolName, query: pools } = usePoolNames();
  const scopeList = scopes.data?.scopes ?? [];
  const scopeId = scopeList.find((scope) => scope.slug === search.scope)?.id;
  const allRows =
    list.data === undefined
      ? []
      : agentRows(
          list.data,
          attention.data?.entries ?? [],
          new Map(scopeList.map((scope) => [scope.id, scope])),
          poolName,
        );
  const ready =
    list.data !== undefined &&
    scopes.data !== undefined &&
    pools.data !== undefined &&
    attention.data !== undefined;
  const [revision, setRevision] = useState(0);
  const orderKey = JSON.stringify([search, revision, ready]);
  const sort = search.sort ?? { key: "lastRun", direction: "desc" };
  const base = filterRows(allRows, {
    kind: search.kind,
    tag: search.tag,
    createdBy: search.createdBy,
    query: search.query,
    scopeId,
    show: search.show,
    scopes: scopeList,
  });
  const bounds = lastRunBounds(search.lastRun, new Date(list.dataUpdatedAt));
  const selected = base.filter((row) => {
    if (search.scope !== undefined && scopeId === undefined) return false;
    if (
      search.states.length > 0 &&
      !search.states.some((state) =>
        state === "attention"
          ? row.attention !== undefined
          : row.work === state,
      )
    )
      return false;
    const last =
      row.work === "working"
        ? row.activity?.lastRunStartedAt
        : (row.activity?.lastRunEndedAt ?? row.activity?.lastRunStartedAt);
    if (search.lastRun?.kind === "preset" && search.lastRun.id === "never")
      return last === undefined;
    return (
      bounds === undefined ||
      (last !== undefined && last >= bounds.from && last <= bounds.to)
    );
  });
  const fresh = sortRows(selected, sort, i18n.locale);
  const [snapshot, setSnapshot] = useState({
    key: orderKey,
    ids: fresh.map(getId),
  });
  const ids = snapshot.key === orderKey ? snapshot.ids : fresh.map(getId);
  if (snapshot.key !== orderKey) setSnapshot({ key: orderKey, ids });
  const byId = new Map(allRows.map((row) => [row.agent.id, row]));
  const live = ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
  const stable = useStableOrder({
    rows: live,
    getId,
    sort: (rows) => sortRows(rows, sort, i18n.locale),
    orderKey,
  });
  const stale =
    fresh.length !== ids.length ||
    fresh.some((row, index) => row.agent.id !== stable.rows[index]?.agent.id);
  const page = clampPage(search.page, stable.rows.length, PAGE_SIZE);
  const change = (next: Partial<AgentsSearch>) => {
    onSearch({ ...search, page: 1, ...next });
  };
  const states = [
    { value: "attention", label: t`Needs attention` },
    { value: "working", label: t`Working` },
    { value: "failed", label: t`Failed` },
    { value: "idle", label: t`Idle` },
  ].map((state) => ({
    ...state,
    count: base.filter((row) =>
      state.value === "attention"
        ? row.attention !== undefined
        : row.work === state.value,
    ).length,
  }));
  const tagCounts = new Map<string, number>();
  const creatorIds = new Set<string>();
  for (const { agent } of allRows) {
    for (const tag of agent.tags)
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    if (agent.createdByAgentId !== null) creatorIds.add(agent.createdByAgentId);
  }
  const needs = states[0]?.count ?? 0;
  const dependencyError = scopes.isError || pools.isError || attention.isError;

  return (
    <Page className="max-w-7xl">
      <PageHeader
        title={<Trans>Agents</Trans>}
        count={list.data?.agents.length}
        actions={
          <Button onClick={onCreate}>
            <PlusIcon aria-hidden />
            <Trans>Create agent</Trans>
          </Button>
        }
      />
      <ListToolbar>
        <ListSearch
          value={search.query}
          label={t`Search agents`}
          placeholder={t`Search name, role or tag`}
          onChange={(query) => {
            change({ query });
          }}
        />
        <ScopePicker
          scopes={scopeList}
          variant="filter"
          value={scopeId ?? null}
          onValueChange={(id) => {
            change({ scope: scopeList.find((scope) => scope.id === id)?.slug });
          }}
        />
        <MultiSelect
          label={t`State`}
          value={search.states}
          options={states}
          onValueChange={(values) => {
            change({
              states: values.filter((value): value is AgentStateFilter =>
                ["attention", "working", "failed", "idle"].includes(value),
              ),
            });
          }}
        />
        <MultiSelect
          label={t`Kind`}
          options={AgentKind.options.map((kind) => ({
            value: kind,
            label: kindLabels[kind].label,
            description: kindLabels[kind].meaning,
          }))}
          value={search.kind ?? []}
          onValueChange={(values) => {
            change({
              kind: values.flatMap((value) => {
                const parsed = AgentKind.safeParse(value);
                return parsed.success ? [parsed.data] : [];
              }),
            });
          }}
        />
        <MultiSelect
          label={t`Tag`}
          options={Array.from(tagCounts, ([tag, count]) => ({
            value: tag,
            label: tag,
            count,
          })).sort((a, b) => a.label.localeCompare(b.label, i18n.locale))}
          value={search.tag ?? []}
          onValueChange={(tag) => {
            change({ tag });
          }}
        />
        <MultiSelect
          label={t`Created by`}
          options={allRows
            .filter(({ agent }) => creatorIds.has(agent.id))
            .map(({ agent }) => ({ value: agent.id, label: agent.name }))
            .sort((a, b) => a.label.localeCompare(b.label, i18n.locale))}
          value={search.createdBy ?? []}
          onValueChange={(createdBy) => {
            change({ createdBy });
          }}
        />
        <DateRangePicker
          label={t`Last run`}
          value={search.lastRun}
          onValueChange={(lastRun) => {
            change({ lastRun });
          }}
          presets={[
            { id: "last-hour", label: t`Last hour` },
            { id: "today", label: t`Today` },
            { id: "last-24-hours", label: t`Last 24 hours` },
            { id: "last-7-days", label: t`Last 7 days` },
          ]}
          extras={[{ id: "never", label: t`Never ran` }]}
        />
        <SearchableSelect
          label={t`Agents`}
          variant="filter"
          value={search.show === "active" ? null : search.show}
          options={[
            { value: "archived", label: t`Archived` },
            { value: "all", label: t`Include archived` },
          ]}
          onValueChange={(show) => {
            change({
              show: show === "archived" || show === "all" ? show : "active",
            });
          }}
        />
        {needs === 0 ? null : (
          <Button
            variant="ghost"
            size="sm"
            className="text-attention"
            aria-pressed={
              search.states.length === 1 && search.states[0] === "attention"
            }
            onClick={() => {
              change({
                states:
                  search.states.length === 1 && search.states[0] === "attention"
                    ? []
                    : ["attention"],
              });
            }}
          >
            <AlertTriangleIcon aria-hidden />
            <Trans>Needs attention {needs}</Trans>
          </Button>
        )}
      </ListToolbar>
      {dependencyError ? (
        <ErrorState
          variant={
            scopes.data !== undefined &&
            pools.data !== undefined &&
            attention.data !== undefined
              ? "inline"
              : "section"
          }
          message={
            <Trans>The scopes, pools or attention could not be loaded.</Trans>
          }
          isRetrying={
            scopes.isFetching || pools.isFetching || attention.isFetching
          }
          onRetry={() => {
            void scopes.refetch();
            void pools.refetch();
            void attention.refetch();
          }}
        />
      ) : null}
      {list.isError && list.data !== undefined ? (
        <InlineError
          message={<Trans>The agents could not be refreshed.</Trans>}
          onRetry={() => {
            void list.refetch();
          }}
          isRetrying={list.isFetching}
        />
      ) : null}
      {list.isError && list.data === undefined ? (
        <ErrorState
          message={<Trans>The agents could not be loaded.</Trans>}
          onRetry={() => {
            void list.refetch();
          }}
          isRetrying={list.isFetching}
        />
      ) : list.isPending || (!ready && !dependencyError) ? (
        <SkeletonRows variant="table" rows={6} label={t`Loading agents`} />
      ) : stable.rows.length === 0 ? (
        <EmptyState
          title={<Trans>No agents match these filters.</Trans>}
          action={
            <Button
              variant="ghost"
              onClick={() => {
                onSearch({
                  query: "",
                  scope: undefined,
                  show: "active",
                  sort: search.sort,
                  states: [],
                  lastRun: null,
                  page: 1,
                });
              }}
            >
              <Trans>Clear filters</Trans>
            </Button>
          }
        />
      ) : (
        <AgentTable
          rows={stable.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
          sort={sort}
          focusRef={tableRef}
          onSort={(key) => {
            change({ sort: nextSort(sort, key) });
          }}
        />
      )}
      {list.data !== undefined ? (
        <TableFooter
          page={page}
          pageSize={PAGE_SIZE}
          total={stable.rows.length}
          tableRef={tableRef}
          stale={stale}
          onResort={() => {
            setRevision((value) => value + 1);
          }}
          onPage={(next) => {
            change({ page: next });
          }}
        />
      ) : null}
    </Page>
  );
}
