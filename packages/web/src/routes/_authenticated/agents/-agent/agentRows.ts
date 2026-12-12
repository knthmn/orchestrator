import type {
  AgentActivityDto,
  AgentDto,
  AgentListDto,
  AgentMachineDto,
  AgentShow,
  AgentSortKey,
  SortDirection,
} from "@/definitions/agent.defn";
import type { AttentionEntryDto } from "@/definitions/attention.defn";
import type { ScopeColor, ScopeDto } from "@/definitions/scope.defn";
import { isWithin } from "@/lib/scopeTree";

import {
  matchesAgentAnalyticsFilters,
  type AnalyticsSelections,
} from "./agentAnalyticsFilters";

export type AgentSort = { key: AgentSortKey; direction: SortDirection };

type WorkState = "working" | "failed" | "idle" | "archived";

export type AgentRow = {
  agent: AgentDto;
  scopeName: string;
  scopeSlug: string;
  scopeColor: ScopeColor | undefined;
  poolName: string;
  creatorName?: string | undefined;
  isDefault?: boolean;
  attention: AttentionEntryDto | undefined;
  work: WorkState;
  activity: AgentActivityDto | undefined;
  machine: AgentMachineDto;
};

export function agentRows(
  list: AgentListDto,
  attention: readonly AttentionEntryDto[],
  scopes: ReadonlyMap<
    string,
    {
      name: string;
      slug: string;
      color: ScopeColor;
      defaultAgentId?: string | null;
    }
  >,
  poolName: (poolId: string) => string | undefined = () => undefined,
): AgentRow[] {
  const names = new Map(list.agents.map((agent) => [agent.id, agent.name]));
  const needs = new Map(attention.map((item) => [item.agentId, item]));
  const activity = new Map(list.activity.map((item) => [item.agentId, item]));
  const machines = new Map(list.machines.map((item) => [item.agentId, item]));
  const byCreation = list.agents.toSorted(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  const rows = byCreation.map((agent): AgentRow => {
    const agentActivity = activity.get(agent.id);
    const archived = agent.archivedAt !== null;
    return {
      agent,
      creatorName:
        agent.createdByAgentId === null
          ? undefined
          : names.get(agent.createdByAgentId),
      scopeName: scopes.get(agent.scopeId)?.name ?? "",
      scopeSlug: scopes.get(agent.scopeId)?.slug ?? "",
      scopeColor: scopes.get(agent.scopeId)?.color,
      poolName: poolName(agent.poolId) ?? "",
      isDefault: scopes.get(agent.scopeId)?.defaultAgentId === agent.id,
      attention: archived ? undefined : needs.get(agent.id),
      work: archived
        ? "archived"
        : agentActivity?.working === true
          ? "working"
          : agentActivity?.failed === true
            ? "failed"
            : "idle",
      activity: agentActivity,
      machine: machines.get(agent.id) ?? { agentId: agent.id, state: "off" },
    };
  });
  return rows;
}

export function filterRows(
  rows: readonly AgentRow[],
  filter: AnalyticsSelections & {
    query: string;
    scopeId: string | undefined;
    show: AgentShow;
    scopes: readonly Pick<ScopeDto, "id" | "parentId">[];
  },
): AgentRow[] {
  const query = filter.query.trim().toLocaleLowerCase();
  return rows.filter(({ agent }) => {
    if (!matchesAgentAnalyticsFilters(agent, filter)) return false;
    const archived = agent.archivedAt !== null;
    if (filter.show === "active" && archived) return false;
    if (filter.show === "archived" && !archived) return false;
    if (
      filter.scopeId !== undefined &&
      !isWithin([...filter.scopes], agent.scopeId, filter.scopeId)
    ) {
      return false;
    }
    return (
      query === "" ||
      [agent.name, agent.role, ...agent.tags].some((text) =>
        text.toLocaleLowerCase().includes(query),
      )
    );
  });
}

const WORK_ORDER: Record<WorkState, number> = {
  archived: 0,
  idle: 1,
  failed: 2,
  working: 3,
};

export const GIB = 1024 ** 3;

const FIRST_DIRECTION: Record<AgentSortKey, SortDirection> = {
  agent: "asc",
  scope: "asc",
  pool: "asc",
  tags: "asc",
  createdBy: "asc",
  state: "desc",
  lastRun: "desc",
  memory: "desc",
  cpu: "desc",
};

function sortValue(row: AgentRow, key: AgentSortKey): string | number | null {
  switch (key) {
    case "agent":
      return row.agent.name;
    case "scope":
      return row.scopeName;
    case "tags":
      return row.agent.tags.length ? row.agent.tags.join(", ") : null;
    case "createdBy":
      return row.creatorName ?? null;
    case "pool":
      return row.poolName;
    case "state":
      return row.attention === undefined ? WORK_ORDER[row.work] : 4;
    case "lastRun":
      return (
        (row.work === "working"
          ? row.activity?.lastRunStartedAt
          : (row.activity?.lastRunEndedAt ?? row.activity?.lastRunStartedAt)
        )?.getTime() ?? null
      );
    case "memory":
      return row.machine.state === "on"
        ? (row.machine.memoryUsedBytes ?? null)
        : null;
    case "cpu":
      return row.machine.state === "on"
        ? (row.machine.cpuPercent ?? null)
        : null;
  }
}

export function sortRows(
  rows: readonly AgentRow[],
  sort: AgentSort | undefined,
  locale: string,
): AgentRow[] {
  if (sort === undefined) return [...rows];
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  const sign = sort.direction === "asc" ? 1 : -1;
  return rows.toSorted((a, b) => {
    const left = sortValue(a, sort.key);
    const right = sortValue(b, sort.key);
    if (left === right) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    const order =
      typeof left === "string" && typeof right === "string"
        ? collator.compare(left, right)
        : Number(left) - Number(right);
    return sign * order;
  });
}

export function nextSort(
  current: AgentSort | undefined,
  key: AgentSortKey,
): AgentSort | undefined {
  const first = FIRST_DIRECTION[key];
  if (current?.key !== key) return { key, direction: first };
  if (current.direction === first) {
    return { key, direction: first === "asc" ? "desc" : "asc" };
  }
  return undefined;
}

export function plainPreview(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|>)\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
