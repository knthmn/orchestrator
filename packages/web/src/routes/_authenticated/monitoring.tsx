import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { MonitoringGroup } from "@/definitions/monitoring.defn";
import { getI18n } from "@/lib/lingui";

import { MonitoringPage } from "./-monitoring/MonitoringPage";

export const Route = createFileRoute("/_authenticated/monitoring")({
  validateSearch: z.object({
    range: z
      .enum(["1h", "24h", "7d", "30d", "custom"])
      .optional()
      .catch(undefined),
    group: MonitoringGroup.optional().catch(undefined),
    scope: z.string().optional().catch(undefined),
    agent: z.uuid().optional().catch(undefined),
    from: z.number().int().min(0).max(8.64e15).optional().catch(undefined),
    to: z.number().int().min(0).max(8.64e15).optional().catch(undefined),
  }),
  staticData: {
    Breadcrumb: ({ render }) =>
      render({
        label: getI18n()._(msg`Monitoring`),
        linkOptions: { to: "/monitoring" },
      }),
  },
  head: () => ({ meta: [{ title: getI18n()._(msg`Monitoring`) }] }),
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
