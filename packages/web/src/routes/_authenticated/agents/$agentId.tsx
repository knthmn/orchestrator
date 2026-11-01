import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { AgentPage } from "./-agent/AgentPage";
import { AgentPageStatus } from "./-agent/AgentPageStatus";

export const Route = createFileRoute("/_authenticated/agents/$agentId")({
  component: AgentRoute,
  head: () => ({ meta: [{ title: getI18n()._(msg`Agent`) }] }),
});

function AgentRoute() {
  const { agentId } = Route.useParams();
  const agent = useQuery(orpc.agents.get.queryOptions({ input: { agentId } }));
  return agent.data === undefined ? (
    <AgentPageStatus failed={agent.isError} />
  ) : (
    <AgentPage agent={agent.data} />
  );
}
