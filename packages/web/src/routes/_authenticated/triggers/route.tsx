import { msg } from "@lingui/core/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";

export const Route = createFileRoute("/_authenticated/triggers")({
  component: Outlet,
  staticData: { crumbs: staticCrumb(msg`Triggers`, { to: "/triggers" }) },
});
