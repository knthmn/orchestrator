import { msg } from "@lingui/core/macro";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import * as z from "zod";

import {
  AgentShow,
  AgentSortKey,
  SortDirection,
} from "@/definitions/agent.defn";
import { getI18n } from "@/lib/lingui";

import { AgentDialog } from "./-agent/AgentDialog";
import { AgentsPage, type AgentsSearch } from "./-agent/AgentsPage";

export const Route = createFileRoute("/_authenticated/agents/")({
  component: AgentsRoute,
  validateSearch: z.object({
    q: z.string().optional().catch(undefined),
    scope: z.string().optional().catch(undefined),
    show: AgentShow.optional().catch(undefined),
    sort: AgentSortKey.optional().catch(undefined),
    dir: SortDirection.optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Agents`) }] }),
});

function AgentsRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const value: AgentsSearch = {
    query: search.q ?? "",
    scope: search.scope,
    show: search.show ?? "active",
    sort:
      search.sort === undefined
        ? undefined
        : { key: search.sort, direction: search.dir ?? "asc" },
  };
  return (
    <>
      <AgentsPage
        search={value}
        onSearch={(next) => {
          void navigate({
            to: "/agents",
            replace: true,
            search: {
              ...(next.query === "" ? {} : { q: next.query }),
              ...(next.scope === undefined ? {} : { scope: next.scope }),
              ...(next.show === "active" ? {} : { show: next.show }),
              ...(next.sort === undefined
                ? {}
                : { sort: next.sort.key, dir: next.sort.direction }),
            },
          });
        }}
        onCreate={() => {
          setCreating(true);
        }}
      />
      {creating ? (
        <AgentDialog
          onClose={() => {
            setCreating(false);
          }}
          onSaved={(agent) => {
            void navigate({
              to: "/agents/$agentId",
              params: { agentId: agent.id },
            });
          }}
        />
      ) : null}
    </>
  );
}
