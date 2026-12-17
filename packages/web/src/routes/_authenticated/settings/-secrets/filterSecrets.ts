import type { SecretDto } from "@/definitions/secret.defn";

export function filterSecrets<
  T extends Pick<SecretDto, "key" | "description" | "grants" | "valueSetAt">,
>(
  secrets: T[],
  search: {
    scopeIds?: ReadonlySet<string> | undefined;
    agentIds?: ReadonlySet<string> | undefined;
    q?: string | undefined;
    needsValue?: boolean | undefined;
  },
): T[] {
  const query = (search.q ?? "").trim().toLocaleLowerCase();
  const filtered =
    (search.scopeIds?.size ?? 0) > 0 || (search.agentIds?.size ?? 0) > 0;
  return secrets
    .filter(
      (secret) =>
        (!filtered ||
          secret.grants.some((grant) =>
            grant.recipient.kind === "scope"
              ? search.scopeIds?.has(grant.recipient.id) === true
              : search.agentIds?.has(grant.recipient.id) === true,
          )) &&
        (!search.needsValue || secret.valueSetAt === null) &&
        `${secret.key} ${secret.description}`
          .toLocaleLowerCase()
          .includes(query),
    )
    .toSorted((a, b) => a.key.localeCompare(b.key));
}
