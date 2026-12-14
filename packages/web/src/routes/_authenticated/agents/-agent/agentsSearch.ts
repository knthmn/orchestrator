import * as z from "zod";

import {
  listSearchSchema,
  scopeFilterSearch,
} from "@/components/page/listSearch";
import {
  isDateRangePresetId,
  resolvePreset,
  type DateRangeValue,
} from "@/components/ui/date-range-picker";
import { AgentShow, AgentSortKey } from "@/definitions/agent.defn";

import { AgentAnalyticsFilters } from "./agentAnalyticsFilters";

const agentStateSchema = z.enum(["attention", "working", "failed", "idle"]);
export type AgentStateFilter = z.infer<typeof agentStateSchema>;

const [firstSort = "lastRun", ...otherSorts] = AgentSortKey.options;
export const agentsSearchSchema = listSearchSchema([
  firstSort,
  ...otherSorts,
]).extend({
  ...AgentAnalyticsFilters.shape,
  scope: scopeFilterSearch,
  show: AgentShow.optional().catch(undefined),
  states: z.array(agentStateSchema).optional().catch(undefined),
  last: z
    .string()
    .refine((value) => value === "never" || isDateRangePresetId(value))
    .optional()
    .catch(undefined),
  from: z.iso.datetime({ offset: true }).optional().catch(undefined),
  to: z.iso.datetime({ offset: true }).optional().catch(undefined),
});

export type AgentsRouteSearch = z.infer<typeof agentsSearchSchema>;

export function readLastRun(
  search: Pick<AgentsRouteSearch, "last" | "from" | "to">,
): DateRangeValue | null {
  if (search.last !== undefined) return { kind: "preset", id: search.last };
  if (
    search.from !== undefined &&
    search.to !== undefined &&
    new Date(search.from).getTime() <= new Date(search.to).getTime()
  ) {
    return {
      kind: "range",
      from: new Date(search.from),
      to: new Date(search.to),
    };
  }
  return null;
}

export function lastRunBounds(value: DateRangeValue | null, now: Date) {
  if (value?.kind === "range") return value;
  if (value?.kind === "preset" && isDateRangePresetId(value.id))
    return resolvePreset(value.id, now);
  return undefined;
}
