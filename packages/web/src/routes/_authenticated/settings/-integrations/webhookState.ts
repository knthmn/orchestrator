import type { TriggerDto } from "@/definitions/trigger.defn";

export const WEBHOOK_STATES = ["failing", "key-missing", "paused"] as const;
export type WebhookStateName = (typeof WEBHOOK_STATES)[number];

export function customWebhooks(triggers: readonly TriggerDto[]): TriggerDto[] {
  return triggers.filter((trigger) => trigger.kind === "webhook");
}

export function webhookStates(webhook: TriggerDto): WebhookStateName[] {
  return WEBHOOK_STATES.filter((state) =>
    state === "failing"
      ? webhook.failing
      : state === "key-missing"
        ? webhook.webhook?.signingState === "missing"
        : webhook.paused,
  );
}

export function webhookNeedsAttention(webhook: TriggerDto): boolean {
  return webhookStates(webhook).some((state) => state !== "paused");
}

const rank = (webhook: TriggerDto) => {
  const [first] = webhookStates(webhook);
  return first === undefined || first === "paused"
    ? WEBHOOK_STATES.length
    : WEBHOOK_STATES.indexOf(first);
};

export function sortWebhooks(webhooks: readonly TriggerDto[]): TriggerDto[] {
  return webhooks.toSorted(
    (a, b) =>
      rank(a) - rank(b) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
}
