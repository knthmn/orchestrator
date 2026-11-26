import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useOpenQuestions } from "@/components/agent-questions/useOpenQuestions";
import { Page, PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { AgentDialog } from "./-agent/AgentDialog";
import {
  AgentList,
  questionsByAgent,
  questionsFirst,
} from "./-agent/AgentList";

const UNREAD_REFRESH_MS = 10_000;

export const Route = createFileRoute("/_authenticated/agents/")({
  component: AgentsPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Agents`) }] }),
});

function AgentsPage() {
  const list = useQuery({
    ...orpc.agents.list.queryOptions(),
    refetchInterval: UNREAD_REFRESH_MS,
  });
  const unread = new Map(
    (list.data?.unread ?? []).map((item) => [item.agentId, item]),
  );
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scopeNames = new Map(
    (scopes.data?.scopes ?? []).map((scope) => [scope.id, scope.name]),
  );
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const agents = list.data?.agents ?? [];
  const openQuestions = useOpenQuestions();
  const questions = questionsByAgent(openQuestions.data?.questions ?? []);
  const active = questionsFirst(
    agents.filter((agent) => agent.archivedAt === null),
    questions,
  );
  const archived = agents.filter((agent) => agent.archivedAt !== null);

  return (
    <Page>
      <PageHeader
        title={<Trans>Agents</Trans>}
        actions={
          <Button
            onClick={() => {
              setCreating(true);
            }}
          >
            <Trans>Create agent</Trans>
          </Button>
        }
      />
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
          <AgentList
            agents={active}
            scopeNames={scopeNames}
            unread={unread}
            questions={questions}
          />
          {active.length === 1 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Only one agent is here yet. Create an agent for each role your
                team needs, or ask an agent that manages its scope to create
                them.
              </Trans>
            </p>
          ) : null}
          {archived.length === 0 ? null : (
            <section className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">
                <Trans>Archived</Trans>
              </h2>
              <AgentList agents={archived} scopeNames={scopeNames} />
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
    </Page>
  );
}
