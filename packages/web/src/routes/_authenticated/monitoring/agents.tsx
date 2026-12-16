import { createFileRoute } from "@tanstack/react-router";

import { agentsSearch } from "../-monitoring/monitoringSearch";
import { AgentsTab } from "../-monitoring/MonitoringTabs";

export const Route = createFileRoute("/_authenticated/monitoring/agents")({
  validateSearch: agentsSearch,
  component: AgentsTabRoute,
});

function AgentsTabRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AgentsTab
      search={search}
      change={(next) => {
        void navigate({ search: next });
      }}
    />
  );
}
