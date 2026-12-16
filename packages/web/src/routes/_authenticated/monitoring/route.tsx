import { msg } from "@lingui/core/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";

import { MonitoringLayout } from "../-monitoring/MonitoringTabs";

export const Route = createFileRoute("/_authenticated/monitoring")({
  staticData: { crumbs: staticCrumb(msg`Monitoring`) },
  component: MonitoringRoute,
});

function MonitoringRoute() {
  return (
    <MonitoringLayout>
      <Outlet />
    </MonitoringLayout>
  );
}
