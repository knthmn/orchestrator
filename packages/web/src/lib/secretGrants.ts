import type { SecretGrantDto } from "@/definitions/secret.defn";

export function unsupportedGrants(grants: SecretGrantDto[]): SecretGrantDto[] {
  const held = new Set(
    grants.filter((grant) => !grant.delegated).map((grant) => grant.agentId),
  );
  const downstream = new Map<string, string[]>();
  for (const grant of grants) {
    if (grant.delegated && grant.grantedByAgentId !== null) {
      const recipients = downstream.get(grant.grantedByAgentId) ?? [];
      recipients.push(grant.agentId);
      downstream.set(grant.grantedByAgentId, recipients);
    }
  }
  const queue = [...held];
  for (let at = 0; at < queue.length; at++) {
    const issuer = queue[at];
    if (issuer === undefined) continue;
    for (const recipient of downstream.get(issuer) ?? []) {
      if (held.has(recipient)) continue;
      held.add(recipient);
      queue.push(recipient);
    }
  }
  return grants.filter(
    (grant) =>
      grant.delegated &&
      (grant.grantedByAgentId === null || !held.has(grant.grantedByAgentId)),
  );
}

export function cascadingGrants(
  grants: SecretGrantDto[],
  revokedAgentIds: string[],
): SecretGrantDto[] {
  const removed = new Set(revokedAgentIds);
  return unsupportedGrants(
    grants.filter((grant) => !removed.has(grant.agentId)),
  );
}
