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
        orpc.webhookProposals.review.queryOptions({
          input: { webhookId: params["triggerId"] ?? "" },
        }),
      crumbs: ({ i18n, data, params }): Crumb[] => {
        const fallback = i18n._(msg`Webhook`);
        const name = data?.webhookName ?? data?.proposal?.config.name;
        if (data !== undefined && name === undefined)
          return [{ label: fallback, fallback }];
        return [
          {
            label: name,
            fallback,
            linkOptions: {
              to: "/settings/integrations/webhooks/$triggerId",
              params: { triggerId: params["triggerId"] ?? "" },
            },
          },
        ];
      },
    }),
  },
  component: Outlet,
});
