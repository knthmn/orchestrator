import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { useAttention } from "@/components/agent-attention/useAttention";
import { Page, PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FilterSelect, OptionSelect } from "@/components/ui/option-select";
import type { AgentShow } from "@/definitions/agent.defn";
import { usePoolNames } from "@/hooks/usePoolNames";
import { orpc } from "@/lib/orpc";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

import {
  agentRows,
  type AgentSort,
  filterRows,
  GIB,
  nextSort,
  sortRows,
  summarize,
} from "./agentRows";
import { AgentTable } from "./AgentTable";

const AGENTS_REFRESH_MS = 5_000;

export type AgentsSearch = {
  query: string;
  scope: string | undefined;
  show: AgentShow;
  sort: AgentSort | undefined;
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
  const ids = { query: useId(), scope: useId(), show: useId() };
  const list = useQuery({
    ...orpc.agents.list.queryOptions(),
    refetchInterval: AGENTS_REFRESH_MS,
  });
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const attention = useAttention();
  const { poolName } = usePoolNames();
  const now = list.dataUpdatedAt;
  const [draftQuery, setDraftQuery] = useState(search.query);
  const [shownQuery, setShownQuery] = useState(search.query);
  if (search.query !== shownQuery) {
    setShownQuery(search.query);
    setDraftQuery(search.query);
  }
  const scopeList = scopes.data?.scopes ?? [];
  const scopeId =
    search.scope === undefined
      ? undefined
      : scopeList.find((item) => item.slug === search.scope)?.id;
  const scopesById = new Map(scopeList.map((item) => [item.id, item]));
  const allRows =
    list.data === undefined
      ? []
      : agentRows(
          list.data,
          attention.data?.entries ?? [],
          scopesById,
          poolName,
        );
  const shown = sortRows(
    filterRows(allRows, {
      query: draftQuery,
      scopeId,
      show: search.show,
      scopes: scopeList,
    }),
    search.sort,
    i18n.locale,
  );
  const summary = summarize(shown);
  const memoryFormat = new Intl.NumberFormat(i18n.locale, {
    maximumFractionDigits: 1,
  });
  const memoryUsed = memoryFormat.format(summary.memoryUsedBytes / GIB);
  const memoryTotal = memoryFormat.format(summary.memoryTotalBytes / GIB);
  const working = summary.working;
  const activeCount = allRows.filter((row) => row.work !== "archived").length;
  const narrowed = draftQuery.trim() !== "" || scopeId !== undefined;

  return (
    <Page className="max-w-6xl">
      <PageHeader
        title={<Trans>Agents</Trans>}
        actions={
          <Button onClick={onCreate}>
            <Trans>Create agent</Trans>
          </Button>
        }
      />
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch({ ...search, query: draftQuery.trim() });
        }}
      >
        <div className="w-64 space-y-1">
          <Label htmlFor={ids.query}>
            <Trans>Filter by name or role</Trans>
          </Label>
          <Input
            id={ids.query}
            type="search"
            value={draftQuery}
            onChange={(event) => {
              setDraftQuery(event.target.value);
            }}
            onBlur={() => {
              if (draftQuery.trim() !== search.query) {
                onSearch({ ...search, query: draftQuery.trim() });
              }
            }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={ids.scope}>
            <Trans>Scope</Trans>
          </Label>
          <FilterSelect
            id={ids.scope}
            className="w-auto min-w-40"
            value={scopeId === undefined ? undefined : search.scope}
            allLabel={t`All scopes`}
            options={scopeTree(scopeList).map((node) => ({
              value: node.scope.slug,
              label: scopeOptionLabel(node),
            }))}
            onValueChange={(scope) => {
              onSearch({ ...search, query: draftQuery.trim(), scope });
            }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={ids.show}>
            <Trans>Show</Trans>
          </Label>
          <OptionSelect<AgentShow>
            id={ids.show}
            className="w-auto min-w-36"
            value={search.show}
            options={[
              { value: "active", label: t`Active agents` },
              { value: "archived", label: t`Archived agents` },
              { value: "all", label: t`All agents` },
            ]}
            onValueChange={(show) => {
              onSearch({ ...search, query: draftQuery.trim(), show });
            }}
          />
        </div>
        {list.isSuccess ? (
          <ul
            aria-label={t`Summary`}
            className="ms-auto flex flex-wrap pb-2 text-sm text-muted-foreground [&>li+li]:before:px-1.5 [&>li+li]:before:content-['·']"
          >
            <li>
              <Plural value={summary.agents} one="# agent" other="# agents" />
            </li>
            <li>
              <Plural
                value={summary.machinesOn}
                one="# machine running"
                other="# machines running"
              />
            </li>
            {summary.memoryTotalBytes === 0 ? null : (
              <li>
                <Trans>
                  {memoryUsed} of {memoryTotal} GiB
                </Trans>
              </li>
            )}
            <li>
              <Trans>{working} working</Trans>
            </li>
          </ul>
        ) : null}
      </form>
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The agents could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the agents</Trans>
        </p>
      ) : shown.length === 0 ? (
        <div className="space-y-2 rounded-md border px-4 py-6 text-sm">
          <p>
            {search.show === "archived" && !narrowed ? (
              <Trans>No agent is archived.</Trans>
            ) : (
              <Trans>No agent matches these filters.</Trans>
            )}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDraftQuery("");
              onSearch({
                query: "",
                scope: undefined,
                show: "active",
                sort: search.sort,
              });
            }}
          >
            <Trans>Clear the filters</Trans>
          </Button>
        </div>
      ) : (
        <AgentTable
          rows={shown}
          sort={search.sort}
          now={now}
          onSort={(key) => {
            onSearch({
              ...search,
              query: draftQuery.trim(),
              sort: nextSort(search.sort, key),
            });
          }}
        />
      )}
      {list.isSuccess && activeCount === 1 && search.show === "active" ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            Only one agent is here yet. Create an agent for each role your team
            needs, or ask an agent that manages its scope to create them.
          </Trans>
        </p>
      ) : null}
    </Page>
  );
}
