import { Trans } from "@lingui/react/macro";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { PageHeader } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { RelativeTime } from "@/components/ui/relative-time";
import type { TriggerDto } from "@/definitions/trigger.defn";
import type { WebhookProposalDto } from "@/definitions/webhookProposal.defn";

import { AgentLink } from "./AgentLinks";
import { Warning } from "./Notice";
import { TriggerForm } from "./TriggerForm";

export function ProposalAgent({ agentId }: { agentId: string | null }) {
  return agentId === null ? (
    <Trans>A deleted agent</Trans>
  ) : (
    <AgentLink agentId={agentId} />
  );
}

export function LatestRevision({
  proposal,
  children,
}: {
  proposal: WebhookProposalDto;
  children: ReactNode;
}) {
  const [opened] = useState(proposal.revision);
  return (
    <>
      <div role="status">
        {proposal.revision === opened ? null : (
          <Warning>
            <Trans>
              The agent replaced this proposal while it was open. This is the
              new version.
            </Trans>
          </Warning>
        )}
      </div>
      {children}
    </>
  );
}

export function ProposalForm({
  proposal,
  onActivated,
}: {
  proposal: WebhookProposalDto;
  onActivated: (webhook: TriggerDto) => void;
}) {
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        title={proposal.config.name}
        status={
          <StateIndicator state="attention">
            <Trans>Proposed</Trans>
          </StateIndicator>
        }
      />
      <p className="text-sm text-muted-foreground">
        <Trans>
          <ProposalAgent agentId={proposal.agentId} /> proposed this webhook{" "}
          <RelativeTime date={proposal.proposedAt} />.
        </Trans>
      </p>
      <LatestRevision proposal={proposal}>
        <TriggerForm
          key={proposal.revision}
          kind="webhook"
          proposal={proposal}
          onSaved={onActivated}
          onCancel={() => {
            void navigate({ to: "/settings/integrations" });
          }}
        />
      </LatestRevision>
    </>
  );
}

export function DecidedProposal({
  proposal,
}: {
  proposal: WebhookProposalDto;
}) {
  const { decidedBy, decidedAt, note } = proposal;
  const time = decidedAt === null ? null : <RelativeTime date={decidedAt} />;
  return (
    <>
      <PageHeader
        title={proposal.config.name}
        status={
          <StateIndicator state="quiet">
            {proposal.status === "rejected" ? (
              <Trans>Rejected</Trans>
            ) : (
              <Trans>Withdrawn</Trans>
            )}
          </StateIndicator>
        }
      />
      <div className="space-y-2 text-sm">
        <p>
          {proposal.status === "rejected" ? (
            <Trans>
              {decidedBy} rejected this webhook {time}. It was never active.
            </Trans>
          ) : (
            <Trans>
              <ProposalAgent agentId={proposal.agentId} /> withdrew this webhook{" "}
              {time}. It was never active.
            </Trans>
          )}
        </p>
        {note === null ? null : (
          <p className="break-words whitespace-pre-wrap text-muted-foreground">
            {note}
          </p>
        )}
      </div>
    </>
  );
}
