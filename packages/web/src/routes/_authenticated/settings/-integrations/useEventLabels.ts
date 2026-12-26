import { useLingui } from "@lingui/react/macro";

import type {
  IntegrationEventDto,
  IntegrationEventLookup,
  IntegrationEventOutcome,
  IntegrationEventReason,
  WebhookRefusalReason,
} from "@/definitions/integrationEvent.defn";

export function useEventLabels() {
  const { t } = useLingui();
  const outcomes: Record<IntegrationEventOutcome, string> = {
    delivered: t`Delivered`,
    skipped: t`Skipped`,
    rejected: t`Rejected`,
    failed: t`Failed`,
    pending: t`Pending`,
    ignored: t`Ignored`,
    "not recorded": t`Not recorded`,
  };
  const reasons: Record<IntegrationEventReason, string> = {
    "invalid signature": t`Invalid signature.`,
    "stale signature": t`The signature is too old.`,
    "no signing secret": t`No signing secret is set.`,
    "invalid body": t`The request body could not be read.`,
    "own action": t`Action by the connected account.`,
    repeated: t`Repeated delivery.`,
    unsupported: t`This event wakes no agents.`,
    "ci status": t`CI status update.`,
    "other workspace": t`Event from another workspace.`,
    setup: t`Setup request.`,
    unreadable: t`The object can no longer be read.`,
    "unknown sender": t`Unknown sender.`,
    "failed sender check": t`Unknown sender. The mail failed the sender check.`,
    "no event agent": t`No event agent is set.`,
    "no owner": t`No agent owns the object.`,
    "agent archived": t`The agent is archived.`,
    "agent missing": t`The agent no longer exists.`,
    "no connection": t`No connection matches the installation.`,
    "no app credential": t`The connection has no app credential.`,
    "ci limit": t`The hourly limit of CI summaries for this commit was reached.`,
  };
  const refusals: Record<WebhookRefusalReason, string> = {
    paused: t`events are paused`,
    "rate limit": t`of the rate limit`,
    "too large": t`it was too large`,
  };
  const lookup = (value: IntegrationEventLookup, service: string) => {
    switch (value) {
      case "no email":
        return t`Unknown sender. ${service} shows no email.`;
      case "no match":
        return t`Unknown sender. No sign-in email matches.`;
      case "failed":
        return t`Unknown sender. The email lookup failed.`;
    }
  };
  return {
    outcomes,
    refusals,
    detail: (event: IntegrationEventDto, service: string): string => {
      if (event.outcome === "failed" && event.error !== null)
        return event.error;
      if (event.outcome === "pending") return t`Waiting for retry.`;
      if (event.reason === null) return t`No reason recorded.`;
      return event.reason === "unknown sender" && event.lookup !== null
        ? lookup(event.lookup, service)
        : reasons[event.reason];
    },
    sender: ({ sender, ciCommit }: IntegrationEventDto): string | null =>
      sender === null
        ? ciCommit === null
          ? null
          : t`CI summary`
        : (sender.displayName ?? sender.handle ?? sender.id),
    senderDetail: ({
      sender,
      personEmail,
      ciCommit,
    }: IntegrationEventDto): string | null => {
      if (sender === null) {
        const commit = ciCommit?.slice(0, 7);
        return commit === undefined ? null : t`Commit ${commit}`;
      }
      if (personEmail !== null) return personEmail;
      const name = sender.displayName ?? sender.handle ?? sender.id;
      return sender.id.includes("@")
        ? name === sender.id
          ? null
          : sender.id
        : t`Not linked`;
    },
  };
}
