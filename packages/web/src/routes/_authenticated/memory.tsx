import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { scopeFilterSearch } from "@/components/page/listSearch";
import { MemoryCategory, MemorySort } from "@/definitions/memory.defn";

import { MemoryPage } from "./-memory/MemoryPage";

export const Route = createFileRoute("/_authenticated/memory")({
  staticData: { crumbs: staticCrumb(msg`Memory`) },
  component: MemoryRoute,
  validateSearch: z.object({
    sort: MemorySort.optional().catch(undefined),
    q: z.string().optional().catch(undefined),
    category: z
      .preprocess(
        (value) => (typeof value === "string" ? [value] : value),
        z.array(MemoryCategory).transform((value) => [...new Set(value)]),
      )
      .optional()
      .catch(undefined),
    scope: scopeFilterSearch,
  }),
});

function MemoryRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MemoryPage
      query={search.q ?? ""}
      sort={search.sort ?? "date"}
      category={search.category ?? []}
      scope={search.scope ?? []}
      onSearch={(next) => {
        void navigate({
          replace: next.query !== (search.q ?? ""),
          search: {
            ...(next.sort === "date" ? {} : { sort: next.sort }),
            ...(next.query === "" ? {} : { q: next.query }),
            ...(next.category.length === 0 ? {} : { category: next.category }),
            ...(next.scope.length === 0 ? {} : { scope: next.scope }),
          },
        });
      }}
    />
  );
}
