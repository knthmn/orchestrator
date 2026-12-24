import type { IntegrationDto } from "@/definitions/integration.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";

export type ConnectionAttention =
  | "inbound-stopped"
  | "reconnect"
  | "credential"
  | "signing-secret"
  | "signing-secret-ignored";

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
  return attention;
}
