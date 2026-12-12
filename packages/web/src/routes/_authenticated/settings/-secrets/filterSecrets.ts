import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { isWithin } from "@/lib/scopeTree";

export function filterSecrets<
  T extends Pick<SecretDto, "key" | "description" | "scopeId" | "valueSetAt">,
>(
  secrets: T[],
  scopes: Pick<ScopeDto, "id" | "parentId" | "slug">[],
  search: {
    scope?: string | undefined;
    q?: string | undefined;
    needsValue?: boolean | undefined;
  },
): T[] {
  const scope = scopes.find((item) => item.slug === search.scope);
  const query = (search.q ?? "").trim().toLocaleLowerCase();
  return secrets
    .filter(
      (secret) =>
        (search.scope === undefined ||
          (scope !== undefined &&
            isWithin(scopes, secret.scopeId, scope.id))) &&
        (!search.needsValue || secret.valueSetAt === null) &&
        `${secret.key} ${secret.description}`
          .toLocaleLowerCase()
          .includes(query),
    )
    .toSorted((a, b) => a.key.localeCompare(b.key));
}
