import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { scopeFilterIds } from "@/lib/scopeTree";

export function filterSecrets<
  T extends Pick<SecretDto, "key" | "description" | "scopeId" | "valueSetAt">,
>(
  secrets: T[],
  scopes: Pick<ScopeDto, "id" | "parentId" | "slug">[],
  search: {
    scope?: string[] | undefined;
    q?: string | undefined;
    needsValue?: boolean | undefined;
  },
): T[] {
  const inScopes = scopeFilterIds(scopes, search.scope);
  const query = (search.q ?? "").trim().toLocaleLowerCase();
  return secrets
    .filter(
      (secret) =>
        (inScopes === undefined || inScopes.has(secret.scopeId)) &&
        (!search.needsValue || secret.valueSetAt === null) &&
        `${secret.key} ${secret.description}`
          .toLocaleLowerCase()
          .includes(query),
    )
    .toSorted((a, b) => a.key.localeCompare(b.key));
}
