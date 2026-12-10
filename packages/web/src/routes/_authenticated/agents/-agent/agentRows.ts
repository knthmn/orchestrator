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
import type { ModelTierName } from "@/definitions/modelTier.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { isWithin } from "@/lib/scopeTree";

export type AgentSort = { key: AgentSortKey; direction: SortDirection };

type WorkState = "working" | "failed" | "idle" | "archived";

export type AgentRow = {
  agent: AgentDto;
  scopeName: string;
  scopeSlug: string;
  attention: AttentionEntryDto | undefined;
  work: WorkState;
  activity: AgentActivityDto | undefined;
  machine: AgentMachineDto;
};

export function agentRows(
  list: AgentListDto,
  attention: readonly AttentionEntryDto[],
  scopes: ReadonlyMap<string, { name: string; slug: string }>,
): AgentRow[] {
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
      scopeName: scopes.get(agent.scopeId)?.name ?? "",
      scopeSlug: scopes.get(agent.scopeId)?.slug ?? "",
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
  return attentionFirst(rows);
}

function attentionFirst(rows: readonly AgentRow[]): AgentRow[] {
  return rows.toSorted(
    (a, b) =>
      (a.attention?.since.getTime() ?? Infinity) -
      (b.attention?.since.getTime() ?? Infinity),
  );
}

export function filterRows(
  rows: readonly AgentRow[],
  filter: {
    query: string;
    scopeId: string | undefined;
    show: AgentShow;
    scopes: readonly Pick<ScopeDto, "id" | "parentId">[];
  },
): AgentRow[] {
  const query = filter.query.trim().toLocaleLowerCase();
  return rows.filter(({ agent }) => {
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
      [agent.name, agent.slug, agent.role].some((text) =>
        text.toLocaleLowerCase().includes(query),
      )
    );
  });
}

const TIER_ORDER: Record<ModelTierName, number> = {
  small: 0,
  medium: 1,
  large: 2,
};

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
  tier: "desc",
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
    case "tier":
      return TIER_ORDER[row.agent.tier];
    case "state":
      return WORK_ORDER[row.work];
    case "lastRun":
      if (row.work === "working") return Infinity;
      return row.activity?.lastRunEndedAt?.getTime() ?? null;
    case "memory":
      return row.machine.memoryUsedBytes ?? null;
    case "cpu":
      return row.machine.cpuPercent ?? null;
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

type AgentSummary = {
  agents: number;
  machinesOn: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  working: number;
};

export function summarize(rows: readonly AgentRow[]): AgentSummary {
  const summary: AgentSummary = {
    agents: rows.length,
    machinesOn: 0,
    memoryUsedBytes: 0,
    memoryTotalBytes: 0,
    working: 0,
  };
  for (const { machine, work } of rows) {
    if (machine.state === "on") summary.machinesOn++;
    summary.memoryUsedBytes += machine.memoryUsedBytes ?? 0;
    summary.memoryTotalBytes += machine.memoryTotalBytes ?? 0;
    if (work === "working") summary.working++;
  }
  return summary;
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
