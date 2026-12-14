import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { routeCrumbs } from "@/components/page/Breadcrumbs";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { AgentPage } from "./-agent/AgentPage";
import { AgentPageSearch } from "./-agent/agentPageSearch";
import { AgentPageStatus } from "./-agent/AgentPageStatus";

export const Route = createFileRoute("/_authenticated/agents/$agentId")({
  staticData: {
    crumbs: routeCrumbs({
      query: ({ params }) =>
        orpc.agents.get.queryOptions({
          input: { agentId: params["agentId"] ?? "" },
        }),
      crumbs: ({ i18n, data }) => [
        { label: data?.name, fallback: i18n._(msg`Agent`) },
      ],
    }),
  },
  component: AgentRoute,
  validateSearch: AgentPageSearch,
  head: () => ({ meta: [{ title: getI18n()._(msg`Agent`) }] }),
});

function AgentRoute() {
  const { agentId } = Route.useParams();
  const { subagent } = Route.useSearch();
  const agent = useQuery(orpc.agents.get.queryOptions({ input: { agentId } }));
  return agent.data === undefined ? (
    <AgentPageStatus
      failed={agent.isError}
      onRetry={() => {
        void agent.refetch();
      }}
      isRetrying={agent.isFetching}
    />
  ) : (
    <AgentPage key={agentId} agent={agent.data} subagent={subagent} />
  );
}
