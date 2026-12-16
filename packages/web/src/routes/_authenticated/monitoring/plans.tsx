import { createFileRoute } from "@tanstack/react-router";

import { rangeSearch } from "../-monitoring/monitoringSearch";
import { PlansRangeTab } from "../-monitoring/MonitoringTabs";

export const Route = createFileRoute("/_authenticated/monitoring/plans")({
  validateSearch: rangeSearch,
  component: PlansRangeTabRoute,
});

function PlansRangeTabRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <PlansRangeTab
      search={search}
      change={(next) => {
        void navigate({ search: next });
      }}
    />
  );
}
