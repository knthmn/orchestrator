import { useLingui } from "@lingui/react/macro";

import type { IntegrationDto } from "@/definitions/integration.defn";

import type { ConnectionAttention } from "./connectionAttention";

export function connectionService(item: IntegrationDto) {
  return item.account === null
    ? item.kind
    : item.account.provider === "google"
      ? "google"
      : "oauth";
}

export function useConnectionLabels() {
  const { t } = useLingui();
  const attention: Record<ConnectionAttention, string> = {
    credential: t`Needs credential`,
    reconnect: t`Reconnect required`,
    "signing-secret": t`Missing signing secret`,
    "signing-secret-ignored": t`New secret ignored`,
    "inbound-stopped": t`Inbound mail stopped`,
    "events-paused": t`Events paused`,
    "event-failed": t`Last event failed`,
    "event-rejected": t`Last event rejected`,
  };
  const service = (item: IntegrationDto) =>
    connectionService(item) === "google" ? t`Google` : item.kindName;
  return {
    attention,
    service,
    serviceDetail: (item: IntegrationDto) => {
      const name = service(item);
      const detail =
        item.account?.provider === "generic"
          ? item.account.appName
          : item.serviceHost;
      return detail === null ? name : t`${name}, ${detail}`;
    },
    account: (item: IntegrationDto): { label: string; known: boolean } => {
      if (item.account !== null)
        return item.account.verified
          ? { label: item.account.accountLabel, known: true }
          : { label: t`Not verified`, known: false };
      if (item.credential?.valueSet !== true)
        return { label: t`None`, known: false };
      return item.connectedAccount === null
        ? { label: t`Unknown`, known: false }
        : { label: item.connectedAccount, known: true };
    },
  };
}
