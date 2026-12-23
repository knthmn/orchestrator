import { msg } from "@lingui/core/macro";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { type Crumb, routeCrumbs } from "@/components/page/Breadcrumbs";
import { Page } from "@/components/page/Page";
import { orpc } from "@/lib/orpc";

export const Route = createFileRoute("/_authenticated/triggers/$triggerId")({
  staticData: {
    crumbs: routeCrumbs({
      query: ({ params }) =>
        orpc.triggers.get.queryOptions({
          input: { triggerId: params["triggerId"] ?? "" },
        }),
      crumbs: ({ i18n, data, params }): Crumb[] => [
        {
          label: data?.name,
          fallback: i18n._(msg`Trigger`),
          linkOptions: {
            to: "/triggers/$triggerId",
            params: { triggerId: params["triggerId"] ?? "" },
          },
        },
      ],
    }),
  },
  component: () => (
    <Page>
      <Outlet />
    </Page>
  ),
});
