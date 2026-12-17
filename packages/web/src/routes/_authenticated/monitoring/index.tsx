import { createFileRoute, redirect } from "@tanstack/react-router";

import { agentsSearch } from "../-monitoring/monitoringSearch";

export const Route = createFileRoute("/_authenticated/monitoring/")({
  validateSearch: agentsSearch,
  beforeLoad: ({ search: { range, from, to, ...filters } }) => {
    if (Object.values(filters).some((value) => value !== undefined))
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
