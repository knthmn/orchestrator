import { msg } from "@lingui/core/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { type Crumb, routeCrumbs } from "@/components/page/Breadcrumbs";
import { orpc } from "@/lib/orpc";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks/$triggerId",
)({
  staticData: {
    crumbs: routeCrumbs({
      query: ({ params }) =>
        orpc.triggers.get.queryOptions({
          input: { triggerId: params["triggerId"] ?? "" },
        }),
      crumbs: ({ i18n, data, params }): Crumb[] => [
        {
          label: data?.name,
          fallback: i18n._(msg`Webhook`),
          linkOptions: {
            to: "/settings/integrations/webhooks/$triggerId",
            params: { triggerId: params["triggerId"] ?? "" },
          },
        },
      ],
    }),
  },
  component: Outlet,
});
