import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { type Crumb, routeCrumbs } from "@/components/page/Breadcrumbs";
import { orpc } from "@/lib/orpc";

import { ScopesPage } from "./-scope/ScopesPage";
import { ScopesSearch } from "./-scope/scopesSearch";

const scopeCrumbs = routeCrumbs({
  query: () => orpc.scopes.list.queryOptions(),
  crumbs: ({ i18n, data, params, search }): Crumb[] => {
    const fallback = i18n._(msg`Scope`);
    if (data === undefined) return [{ label: undefined, fallback }];
    const scope = data.scopes.find((item) => item.slug === params["scope"]);
    if (scope === undefined) return [{ label: fallback, fallback }];
    return [
      {
        label: scope.name,
        fallback,
        linkOptions: {
          to: "/scopes/$scope",
          params: { scope: scope.slug },
          search: { ...search, historyPage: undefined },
        },
      },
    ];
  },
});

export const Route = createFileRoute("/_authenticated/scopes/$scope")({
  staticData: { crumbs: scopeCrumbs },
  component: ScopeRoute,
  validateSearch: ScopesSearch,
});

function ScopeRoute() {
  const { scope } = Route.useParams();
  const search = Route.useSearch();
  return <ScopesPage slug={scope} search={search} />;
}
