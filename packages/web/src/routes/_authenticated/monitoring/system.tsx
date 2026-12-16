import { createFileRoute } from "@tanstack/react-router";

import { rangeSearch } from "../-monitoring/monitoringSearch";
import { SystemTab } from "../-monitoring/MonitoringTabs";

export const Route = createFileRoute("/_authenticated/monitoring/system")({
  validateSearch: rangeSearch,
  component: SystemTabRoute,
});

function SystemTabRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SystemTab
      search={search}
      change={(next) => {
        void navigate({ search: next });
      }}
    />
  );
}
