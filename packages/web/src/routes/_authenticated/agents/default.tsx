import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { AgentPage } from "./-agent/AgentPage";
import { AgentPageStatus } from "./-agent/AgentPageStatus";

export const Route = createFileRoute("/_authenticated/agents/default")({
  component: DefaultAgentPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Default agent`) }] }),
});

function DefaultAgentPage() {
  const agent = useQuery(orpc.agents.rootDefault.queryOptions());
  return agent.data === undefined ? (
    <AgentPageStatus failed={agent.isError} />
  ) : (
    <AgentPage agent={agent.data} />
  );
}
