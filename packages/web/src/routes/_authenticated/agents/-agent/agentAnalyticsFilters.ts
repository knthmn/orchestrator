import * as z from "zod";

import {
  type AgentDto,
  AgentId,
  AgentKind,
  AgentTag,
} from "@/definitions/agent.defn";

function filterValues<T extends z.ZodType<string>>(item: T) {
  return z
    .union([item, z.array(item)])
    .transform((value) => [
      ...new Set(typeof value === "string" ? [value] : value),
    ])
    .optional()
    .catch(undefined);
}

export const AgentAnalyticsFilters = z.object({
  kind: filterValues(AgentKind),
  tag: filterValues(AgentTag),
  createdBy: filterValues(AgentId),
});
export type AnalyticsSelections = z.infer<typeof AgentAnalyticsFilters>;

export function matchesAgentAnalyticsFilters(
  agent: Pick<AgentDto, "kind" | "tags" | "createdByAgentId">,
  filters: AnalyticsSelections,
) {
  return (
    (!filters.kind?.length || filters.kind.includes(agent.kind)) &&
    (!filters.tag?.length ||
      filters.tag.some((tag) => agent.tags.includes(tag))) &&
    (!filters.createdBy?.length ||
      (agent.createdByAgentId !== null &&
        filters.createdBy.includes(agent.createdByAgentId)))
  );
}
