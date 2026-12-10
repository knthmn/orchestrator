import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";

import { ScopesPage } from "./-scope/ScopesPage";
import { ScopesSearch } from "./-scope/scopesSearch";

export const Route = createFileRoute("/_authenticated/scopes/")({
  component: ScopesIndex,
  validateSearch: ScopesSearch,
  head: () => ({ meta: [{ title: getI18n()._(msg`Scopes`) }] }),
});

function ScopesIndex() {
  const search = Route.useSearch();
  return <ScopesPage slug={undefined} search={search} />;
}
