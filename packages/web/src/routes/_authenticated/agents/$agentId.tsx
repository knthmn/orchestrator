import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { agentNameMessage } from "@/components/agent/AgentName";
import { routeCrumbs } from "@/components/page/Breadcrumbs";
import { client, orpc } from "@/lib/orpc";

import { AgentPage } from "./-agent/AgentPage";
import { AgentPageSearch } from "./-agent/agentPageSearch";
import { AgentPageStatus } from "./-agent/AgentPageStatus";

export const Route = createFileRoute("/_authenticated/agents/$agentId")({
  staticData: {
    crumbs: routeCrumbs({
      query: ({ params }) => {
        const input = { agentId: params["agentId"] ?? "" };
        return {
          queryKey: [...orpc.agents.get.queryKey({ input }), "label"],
          queryFn: async () => {
            const [agent, scopes] = await Promise.all([
              client.agents.get(input),
              client.scopes.list().catch(() => undefined),
            ]);
            const scope = scopes?.scopes.find(
              (item) => item.id === agent.scopeId,
            );
            return { name: agent.name, scopeName: scope?.name };
          },
        };
      },
      crumbs: ({ i18n, data }) => {
        const name = data?.name;
        const scopeName = data?.scopeName;
        return [
          {
            label:
              name === undefined
                ? undefined
                : scopeName === undefined
                  ? name
                  : i18n._(agentNameMessage(name, scopeName)),
            fallback: i18n._(msg`Agent`),
          },
        ];
      },
    }),
  },
  component: AgentRoute,
  validateSearch: AgentPageSearch,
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
