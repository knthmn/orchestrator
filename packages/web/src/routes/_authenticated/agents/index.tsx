import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { AgentDto } from "@/definitions/agent.defn";
import { useTierLabels } from "@/hooks/useTierLabels";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { AgentDialog } from "./-agent/AgentDialog";

export const Route = createFileRoute("/_authenticated/agents/")({
  component: AgentsPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Agents`) }] }),
});

function AgentsPage() {
  const list = useQuery(orpc.agents.list.queryOptions());
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const agents = list.data?.agents ?? [];
  const active = agents.filter((agent) => agent.archivedAt === null);
  const archived = agents.filter((agent) => agent.archivedAt !== null);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">
          <Trans>Agents</Trans>
        </h1>
        <Button
          onClick={() => {
            setCreating(true);
          }}
        >
          <Trans>Create agent</Trans>
        </Button>
      </div>
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The agents could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the agents</Trans>
        </p>
      ) : (
        <>
          <AgentList agents={active} />
          {active.length === 1 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Only the lead is here yet. Create an agent for each role your
                team needs, or ask the lead to create them.
              </Trans>
            </p>
          ) : null}
          {archived.length === 0 ? null : (
            <section className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">
                <Trans>Archived</Trans>
              </h2>
              <AgentList agents={archived} />
            </section>
          )}
        </>
      )}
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
    </div>
  );
}

function AgentList({ agents }: { agents: AgentDto[] }) {
  const { t } = useLingui();
  const { tierName } = useTierLabels();
  return (
    <ul className="divide-y rounded-md border">
      {agents.map((agent) => {
        const tier = tierName(agent.tier);
        return (
          <li key={agent.id}>
            <Link
              to="/agents/$agentId"
              params={{ agentId: agent.id }}
              className="block px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
            >
              <span className="font-medium break-words">{agent.name}</span>
              <span className="block text-sm text-muted-foreground">
                {[agent.role, `@${agent.slug}`, t`${tier} tier`]
                  .filter((part) => part !== "")
                  .join(" · ")}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
