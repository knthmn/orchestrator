import { msg } from "@lingui/core/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks",
)({
  staticData: {
    crumbs: staticCrumb(msg`Webhooks`, {
      to: "/settings/integrations/webhooks",
    }),
  },
  component: () => (
    <div className="space-y-6">
      <Outlet />
    </div>
  ),
});
