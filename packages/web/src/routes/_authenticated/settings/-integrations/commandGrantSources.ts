import type { ScopeDto } from "@/definitions/scope.defn";
import type { ScopeNode } from "@/lib/scopeTree";

export function commandGrantSources(
  tree: ScopeNode[],
  grants: readonly { scopeId: string; includeDescendants: boolean }[],
) {
  const direct = new Map(grants.map((grant) => [grant.scopeId, grant]));
  const sources = new Map<string, readonly ScopeDto[]>();
  const inheritable = new Map<string, readonly ScopeDto[]>();
  for (const { scope } of tree) {
    const ancestors = scope.parentId
      ? (inheritable.get(scope.parentId) ?? [])
      : [];
    const grant = direct.get(scope.id);
    const here = grant ? [scope, ...ancestors] : ancestors;
    sources.set(scope.id, here);
    inheritable.set(scope.id, grant?.includeDescendants ? here : ancestors);
  }
  return sources;
}

export function scopeLineageReader(
  scopes: readonly Pick<ScopeDto, "id" | "parentId">[],
) {
  const parents = new Map(scopes.map((scope) => [scope.id, scope.parentId]));
  const cache = new Map<string, string[]>();
  return (id: string) => {
    const cached = cache.get(id);
    if (cached) return cached;
    const seen = new Set<string>();
    for (
      let current: string | null | undefined = id;
      current != null && parents.has(current) && !seen.has(current);
      current = parents.get(current)
    )
      seen.add(current);
    const chain = [...seen];
    cache.set(id, chain);
    return chain;
  };
}
