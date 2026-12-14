import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { ancestorIds } from "@/lib/scopeTree";

export function eligibleSecrets(
  secrets: SecretDto[],
  scopes: ScopeDto[],
  scopeId: string,
) {
  const ranks = new Map(
    ancestorIds(scopes, scopeId).map((id, rank) => [id, rank]),
  );
  const nearest = new Map<string, { secret: SecretDto; rank: number }>();
  for (const secret of secrets) {
    const rank = ranks.get(secret.scopeId);
    if (rank === undefined) continue;
    const current = nearest.get(secret.key);
    if (!current || rank < current.rank)
      nearest.set(secret.key, { secret, rank });
  }
  return [...nearest.values()]
    .flatMap(({ secret, rank }) =>
      rank === 0 || secret.includeChildScopes ? [secret] : [],
    )
    .toSorted((a, b) => a.key.localeCompare(b.key));
}
