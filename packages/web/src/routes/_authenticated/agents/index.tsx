import { msg } from "@lingui/core/macro";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { getI18n } from "@/lib/lingui";

import { AgentDialog } from "./-agent/AgentDialog";
import { AgentsPage } from "./-agent/AgentsPage";
import { agentsSearchSchema, readLastRun } from "./-agent/agentsSearch";

export const Route = createFileRoute("/_authenticated/agents/")({
  component: AgentsRoute,
  validateSearch: agentsSearchSchema,
  staticData: {
    Breadcrumb: ({ render }) =>
      render({
        label: getI18n()._(msg`Agents`),
        linkOptions: { to: "/agents" },
      }),
  },
  head: () => ({ meta: [{ title: getI18n()._(msg`Agents`) }] }),
});

function AgentsRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <AgentsPage
        search={{
          kind: search.kind,
          tag: search.tag,
          createdBy: search.createdBy,
          query: search.q ?? "",
          scope: search.scope,
          show: search.show ?? "active",
          sort: {
            key: search.sort ?? "lastRun",
            direction:
              search.dir ??
              (search.sort === undefined || search.sort === "lastRun"
                ? "desc"
                : "asc"),
          },
          page: search.page ?? 1,
          states: search.states ?? [],
          lastRun: readLastRun(search),
        }}
        onSearch={(next) => {
          void navigate({
            to: "/agents",
            replace: true,
            search: {
              page: next.page,
              kind: next.kind?.length ? next.kind : undefined,
              tag: next.tag?.length ? next.tag : undefined,
              createdBy: next.createdBy?.length ? next.createdBy : undefined,
              states: next.states.length === 0 ? undefined : next.states,
              last:
                next.lastRun?.kind === "preset" ? next.lastRun.id : undefined,
              from:
                next.lastRun?.kind === "range"
                  ? next.lastRun.from.toISOString()
                  : undefined,
              to:
                next.lastRun?.kind === "range"
                  ? next.lastRun.to.toISOString()
                  : undefined,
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
          defaultScopeSlug={search.scope}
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
