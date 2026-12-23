import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { NotFound } from "@/components/page/NotFound";
import type { WebhookReviewDto } from "@/definitions/webhookProposal.defn";
import { orpc } from "@/lib/orpc";

import {
  forgetIssuedKey,
  readIssuedKey,
} from "../../../triggers/-trigger/issuedKeys";
import {
  DecidedProposal,
  ProposalForm,
} from "../../../triggers/-trigger/ProposalForm";
import { REFRESH_MS } from "../../../triggers/-trigger/refresh";
import { TriggerDetails } from "../../../triggers/-trigger/TriggerDetails";
import { TriggerLoader } from "../../../triggers/-trigger/TriggerLoader";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks/$triggerId/",
)({ component: WebhookPage });

function WebhookPage() {
  const { triggerId } = Route.useParams();
  return <Webhook key={triggerId} triggerId={triggerId} />;
}

function Webhook({ triggerId }: { triggerId: string }) {
  const { t } = useLingui();
  const [announcement, setAnnouncement] = useState<string>();
  const review = useQuery({
    ...orpc.webhookProposals.review.queryOptions({
      input: { webhookId: triggerId },
    }),
    refetchInterval: ({ state }) =>
      state.data === undefined || state.data.webhookName === null
        ? false
        : REFRESH_MS,
    refetchOnWindowFocus: false,
  });
  if (review.data === undefined)
    return review.isError ? (
      <ErrorState
        message={t`The webhook could not be loaded.`}
        onRetry={() => {
          void review.refetch();
        }}
        isRetrying={review.isFetching}
      />
    ) : (
      <SkeletonRows label={t`Loading webhook`} />
    );
  const { webhookName, proposal } = review.data;
  if (webhookName !== null)
    return (
      <ActiveWebhook
        triggerId={triggerId}
        review={review.data}
        announcement={announcement}
      />
    );
  if (proposal?.kind !== "new" || proposal.status === "approved")
    return <NotFound />;
  return proposal.status === "pending" ? (
    <ProposalForm
      proposal={proposal}
      onActivated={({ paused }) => {
        setAnnouncement(
          paused ? t`Created the webhook paused.` : t`Activated the webhook.`,
        );
      }}
    />
  ) : (
    <DecidedProposal proposal={proposal} />
  );
}

function ActiveWebhook({
  triggerId,
  review,
  announcement,
}: {
  triggerId: string;
  review: WebhookReviewDto;
  announcement: string | undefined;
}) {
  const [issuedKey, setIssuedKey] = useState(() => readIssuedKey(triggerId));
  useEffect(() => {
    forgetIssuedKey(triggerId);
  }, [triggerId, issuedKey]);
  const { proposal, approved } = review;
  return (
    <TriggerLoader live kind="webhook" triggerId={triggerId}>
      {(trigger) => (
        <TriggerDetails
          trigger={trigger}
          announcement={announcement}
          issuedKey={issuedKey}
          change={
            proposal?.kind === "change" && proposal.status === "pending"
              ? proposal
              : null
          }
          approved={trigger.owner === null ? approved : null}
          onApproved={() => {
            setIssuedKey(readIssuedKey(triggerId) ?? issuedKey);
          }}
        />
      )}
    </TriggerLoader>
  );
}
