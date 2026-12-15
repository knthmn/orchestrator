import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { MemoryCategory, MemorySort } from "@/definitions/memory.defn";
import { getI18n } from "@/lib/lingui";

import { MemoryPage } from "./-memory/MemoryPage";

export const Route = createFileRoute("/_authenticated/memory")({
  staticData: { crumbs: staticCrumb(msg`Memory`) },
  component: MemoryRoute,
  validateSearch: z.object({
    sort: MemorySort.optional().catch(undefined),
    q: z.string().optional().catch(undefined),
    category: MemoryCategory.optional().catch(undefined),
    scope: z.string().optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Memory`) }] }),
});

function MemoryRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MemoryPage
      query={search.q ?? ""}
      sort={search.sort ?? "date"}
      category={search.category}
      scope={search.scope}
      onSearch={(next) => {
        void navigate({
          replace: next.query !== (search.q ?? ""),
          search: {
            ...(next.sort === "date" ? {} : { sort: next.sort }),
            ...(next.query === "" ? {} : { q: next.query }),
            ...(next.category === undefined ? {} : { category: next.category }),
            ...(next.scope === undefined ? {} : { scope: next.scope }),
          },
        });
      }}
    />
  );
}
