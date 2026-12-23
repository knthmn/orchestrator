import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";

import { useAgentLabels } from "@/components/agent/AgentName";
import { InlineError } from "@/components/page/ListStates";
import { ResourceList, ResourceRow } from "@/components/page/ResourceRow";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { orpc } from "@/lib/orpc";

export function WebhookProposals() {
  const { t } = useLingui();
  const { label } = useAgentLabels();
  const query = useQuery(orpc.webhookProposals.list.queryOptions());
  const proposals = query.data?.proposals ?? [];
  if (!query.isError && proposals.length === 0) return null;
  return (
    <>
      {query.isError ? (
        <InlineError
          message={t`The proposed webhooks could not be loaded.`}
          onRetry={() => {
            void query.refetch();
          }}
          isRetrying={query.isFetching}
        />
      ) : null}
      {proposals.length === 0 ? null : (
        <Section
          title={<Trans>Webhooks to review</Trans>}
          count={proposals.length}
        >
          <ResourceList>
            {proposals.map((proposal) => (
              <ResourceRow
                key={proposal.id}
                label={proposal.config.name}
                summary={
                  <span className="flex flex-wrap items-center gap-2">
                    {proposal.agentId === null ? null : label(proposal.agentId)}
                    <StateIndicator state="attention">
                      {proposal.kind === "new" ? (
                        <Trans>Proposed</Trans>
                      ) : proposal.outdated ? (
                        <Trans>Outdated change</Trans>
                      ) : (
                        <Trans>Change to review</Trans>
                      )}
                    </StateIndicator>
                  </span>
                }
                link={{
                  to: "/settings/integrations/webhooks/$triggerId",
                  params: { triggerId: proposal.webhookId ?? proposal.id },
                }}
              />
            ))}
          </ResourceList>
        </Section>
      )}
    </>
  );
}
