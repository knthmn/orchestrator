import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { scopeFilterSearch } from "@/components/page/listSearch";
import { AgentKind, AgentTag } from "@/definitions/agent.defn";
import { MonitoringGroup } from "@/definitions/monitoring.defn";

import { MonitoringPage } from "./-monitoring/MonitoringPage";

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

export const Route = createFileRoute("/_authenticated/monitoring")({
  validateSearch: z.object({
    tab: z.enum(["system", "agents", "plans"]).optional().catch(undefined),
    range: z
      .enum(["1h", "24h", "7d", "30d", "custom"])
      .optional()
      .catch(undefined),
    group: MonitoringGroup.optional().catch(undefined),
    scope: scopeFilterSearch,
    agent: z
      .preprocess(
        (value) => (typeof value === "string" ? [value] : value),
        z
          .array(z.uuid())
          .max(500)
          .transform((value) => [...new Set(value)]),
      )
      .optional()
      .catch(undefined),
    tag: listParam(AgentTag),
    kind: listParam(AgentKind),
    from: z.number().int().min(0).max(8.64e15).optional().catch(undefined),
    to: z.number().int().min(0).max(8.64e15).optional().catch(undefined),
  }),
  staticData: { crumbs: staticCrumb(msg`Monitoring`) },
  component: MonitoringRoute,
});
function MonitoringRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MonitoringPage
      search={search}
      change={(next) => {
        void navigate({ search: next });
      }}
    />
  );
}
