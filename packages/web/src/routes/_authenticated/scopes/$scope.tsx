import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { type Crumb, routeCrumbs } from "@/components/page/Breadcrumbs";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { scopePath } from "./-scope/scopeDetails";
import { ScopesPage } from "./-scope/ScopesPage";
import { ScopesSearch } from "./-scope/scopesSearch";

const scopeCrumbs = routeCrumbs({
  query: () => orpc.scopes.list.queryOptions(),
  crumbs: ({ i18n, data, params, search }): Crumb[] => {
    const fallback = i18n._(msg`Scope`);
    if (data === undefined) return [{ label: undefined, fallback }];
    const scope = data.scopes.find((item) => item.slug === params["scope"]);
    if (scope === undefined) return [{ label: fallback, fallback }];
    return [...scopePath(data.scopes, scope.id), scope].map((item) => ({
      label: item.name,
      fallback,
      linkOptions: {
        to: "/scopes/$scope",
        params: { scope: item.slug },
        search: { ...search, historyPage: undefined },
      },
    }));
  },
});

export const Route = createFileRoute("/_authenticated/scopes/$scope")({
  staticData: { crumbs: scopeCrumbs },
  component: ScopeRoute,
  validateSearch: ScopesSearch,
  head: () => ({ meta: [{ title: getI18n()._(msg`Scopes`) }] }),
});

function ScopeRoute() {
  const { scope } = Route.useParams();
  const search = Route.useSearch();
  return <ScopesPage slug={scope} search={search} />;
}
