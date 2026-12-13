import type { ScopeDto } from "@/definitions/scope.defn";
import type { ScopeNode } from "@/lib/scopeTree";

export function commandGrantSources(
  tree: ScopeNode[],
  direct: ReadonlySet<string>,
) {
  const inherited = new Map<string, readonly ScopeDto[]>();
  for (const { scope } of tree) {
    const sources = scope.parentId ? (inherited.get(scope.parentId) ?? []) : [];
    inherited.set(
      scope.id,
      direct.has(scope.id) ? [scope, ...sources] : sources,
    );
  }
  return inherited;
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
