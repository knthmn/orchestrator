import { createFileRoute } from "@tanstack/react-router";

import { ScopesPage } from "./-scope/ScopesPage";
import { ScopesSearch } from "./-scope/scopesSearch";

export const Route = createFileRoute("/_authenticated/scopes/")({
  component: ScopesIndex,
  validateSearch: ScopesSearch,
});

function ScopesIndex() {
  const search = Route.useSearch();
  return <ScopesPage slug={undefined} search={search} />;
}
