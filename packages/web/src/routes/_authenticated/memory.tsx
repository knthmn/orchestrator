import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";
import * as z from "zod";

import { MemoryCategory } from "@/definitions/memory.defn";
import { getI18n } from "@/lib/lingui";

import { MemoryPage } from "./-memory/MemoryPage";

export const Route = createFileRoute("/_authenticated/memory")({
  component: MemoryRoute,
  validateSearch: z.object({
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
      category={search.category}
      scope={search.scope}
      onSearch={(next) => {
        void navigate({
          search: {
            ...(next.query === "" ? {} : { q: next.query }),
            ...(next.category === undefined ? {} : { category: next.category }),
            ...(next.scope === undefined ? {} : { scope: next.scope }),
          },
        });
      }}
    />
  );
}
