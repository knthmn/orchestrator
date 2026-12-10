import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { ScopesPage } from "./-scope/ScopesPage";
import { ScopesSearch } from "./-scope/scopesSearch";

export const Route = createFileRoute("/_authenticated/scopes/$scope")({
  component: ScopeRoute,
  validateSearch: ScopesSearch,
  head: () => ({ meta: [{ title: getI18n()._(msg`Scopes`) }] }),
});

function ScopeRoute() {
  const { scope } = Route.useParams();
  const search = Route.useSearch();
  return <ScopesPage slug={scope} search={search} />;
}
