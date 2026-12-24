import type { IntegrationDto } from "@/definitions/integration.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";

export const CONNECTION_ATTENTION = [
  "credential",
  "reconnect",
  "signing-secret",
  "signing-secret-ignored",
  "inbound-stopped",
  "events-paused",
  "event-failed",
  "event-rejected",
] as const;
export type ConnectionAttention = (typeof CONNECTION_ATTENTION)[number];

function inboundStopped(account: OAuthAccountDto): boolean {
  return (
    account.inbound !== null &&
    account.reconnectRequiredAt === null &&
    account.inbound.error !== null
  );
}

export function connectionAttention(
  connection: IntegrationDto,
): ConnectionAttention[] {
  const { account } = connection;
  if (account !== null) {
    if (inboundStopped(account)) return ["inbound-stopped"];
    return account.reconnectRequiredAt === null ? [] : ["reconnect"];
  }
  if (connection.kind === "oauth") return [];
  const attention: ConnectionAttention[] = [];
  if (connection.credential?.valueSet !== true) attention.push("credential");
  if (
    connection.signingSecretDescription !== null &&
    connection.signingSecret?.valueSet !== true
  )
    attention.push("signing-secret");
  if (connection.signingSecretIgnoredAt !== null)
    attention.push("signing-secret-ignored");
  if (connection.handlers.some((handler) => handler.paused))
    attention.push("events-paused");
  if (connection.handlers.some((handler) => handler.lastRunStatus === "failed"))
    attention.push("event-failed");
  if (connection.handlers.some((handler) => handler.lastEventRejected))
    attention.push("event-rejected");
  return attention;
}
