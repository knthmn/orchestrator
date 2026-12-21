import * as z from "zod";

import { scopeFilterSearch } from "@/components/page/listSearch";
import { AgentKind, AgentTag } from "@/definitions/agent.defn";
import { MonitoringGroup } from "@/definitions/monitoring.defn";

function listParam<T extends z.ZodType<string>>(item: T) {
  return z
    .preprocess(
      (value) => (typeof value === "string" ? [value] : value),
      z
        .array(item)
        .max(500)
        .transform((value) => [...new Set(value)]),
    )
    .optional()
    .catch(undefined);
}

export const rangeSearch = z.object({
  range: z
    .enum(["1h", "24h", "7d", "30d", "custom"])
    .optional()
    .catch(undefined),
  from: z.number().int().min(0).max(8.64e15).optional().catch(undefined),
  to: z.number().int().min(0).max(8.64e15).optional().catch(undefined),
});

export const agentsSearch = rangeSearch.extend({
  group: MonitoringGroup.exclude(["agent"]).optional().catch(undefined),
  scope: scopeFilterSearch,
  agent: listParam(z.uuid()),
  tag: listParam(AgentTag),
  kind: listParam(AgentKind),
});
