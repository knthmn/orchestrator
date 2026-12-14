import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { scopeFilterSearch } from "@/components/page/listSearch";

import { InboxPage } from "./-inbox/InboxPage";

export const Route = createFileRoute("/_authenticated/inbox")({
  staticData: { crumbs: staticCrumb(msg`Inbox`) },
  component: InboxRoute,
  validateSearch: z.object({
    scope: scopeFilterSearch,
  }),
});

function InboxRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <InboxPage
      scope={search.scope ?? []}
      onScopeChange={(scope) => {
        void navigate({ search: scope.length === 0 ? {} : { scope } });
      }}
    />
  );
}
