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
      crumbs: ({ i18n, data, params }): Crumb[] => {
        const fallback = i18n._(msg`Trigger`);
        if (data !== undefined && data.kind !== "schedule")
          return [{ label: fallback, fallback }];
        return [
          {
            label: data?.name,
            fallback,
            linkOptions: {
              to: "/triggers/$triggerId",
              params: { triggerId: params["triggerId"] ?? "" },
            },
          },
        ];
      },
    }),
  },
  component: () => (
    <Page>
      <Outlet />
    </Page>
  ),
});
