import { createFileRoute, redirect } from "@tanstack/react-router";
import * as z from "zod";

import { agentsSearch } from "../-monitoring/monitoringSearch";

export const Route = createFileRoute("/_authenticated/monitoring/")({
  validateSearch: agentsSearch.extend({
    tab: z.enum(["system", "agents", "plans"]).optional().catch(undefined),
  }),
  beforeLoad: ({ search: { tab, range, from, to, ...filters } }) => {
    const filtered = Object.values(filters).some(
      (value) => value !== undefined,
    );
    if (tab === "plans" || tab === "system")
      redirect({
        to: tab === "plans" ? "/monitoring/plans" : "/monitoring/system",
        search: { range, from, to },
        replace: true,
        throw: true,
      });
    if (tab === "agents" || filtered)
      redirect({
        to: "/monitoring/agents",
        search: { range, from, to, ...filters },
        replace: true,
        throw: true,
      });
    redirect({
      to: "/monitoring/system",
      search: { range, from, to },
      replace: true,
      throw: true,
    });
  },
});
