import type { ScopeDto } from "@/definitions/scope.defn";
import { ancestorIds, type ScopeNode } from "@/lib/scopeTree";

type Inherited<T> = { scope: ScopeDto; items: T[] };

export type Layered<T> = {
  own: T[];
  inherited: Inherited<T>[];
  overrides: (item: T) => ScopeDto | undefined;
  overridden: (item: T) => boolean;
};

export function layered<T>(
  scopes: ScopeDto[],
  scopeId: string,
  items: T[],
  owner: (item: T) => string,
  name: (item: T) => string,
): Layered<T> {
  const chain = ancestorIds(scopes, scopeId);
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
  const sorted = items.toSorted((a, b) => name(a).localeCompare(name(b)));
  const nearest = new Map<string, number>();
  for (const item of sorted) {
    const level = chain.indexOf(owner(item));
    if (level === -1) continue;
    const current = nearest.get(name(item));
    if (current === undefined || level < current)
      nearest.set(name(item), level);
  }
  const inherited = chain.slice(1).flatMap((id) => {
    const scope = byId.get(id);
    const own = sorted.filter((item) => owner(item) === id);
    return scope === undefined || own.length === 0
      ? []
      : [{ scope, items: own }];
  });
  return {
    own: sorted.filter((item) => owner(item) === scopeId),
    inherited,
    overrides: (item) => {
      const level = chain.indexOf(owner(item));
      const above = chain
        .slice(level + 1)
        .find((id) =>
          sorted.some(
            (other) => owner(other) === id && name(other) === name(item),
          ),
        );
      return above === undefined ? undefined : byId.get(above);
    },
    overridden: (item) =>
      (nearest.get(name(item)) ?? -1) < chain.indexOf(owner(item)),
  };
}

export function managersOf<
  T extends { scopeId: string; managesScope: boolean; archivedAt: Date | null },
>(scopes: ScopeDto[], scopeId: string, agents: T[]): T[] {
  const chain = ancestorIds(scopes, scopeId);
  return agents
    .filter(
      (agent) =>
        agent.managesScope &&
        agent.archivedAt === null &&
        chain.includes(agent.scopeId),
    )
    .toSorted((a, b) => chain.indexOf(a.scopeId) - chain.indexOf(b.scopeId));
}

export function filterTree(nodes: ScopeNode[], query: string): ScopeNode[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === "") return nodes;
  const matches = (node: ScopeNode) =>
    node.scope.name.toLocaleLowerCase().includes(needle) ||
    node.scope.slug.toLocaleLowerCase().includes(needle);
  const keep = new Set<string>();
  const scopes = nodes.map((node) => node.scope);
  for (const node of nodes) {
    if (matches(node)) {
      for (const id of ancestorIds(scopes, node.scope.id)) keep.add(id);
    }
  }
  return nodes.filter((node) => keep.has(node.scope.id));
}

export function scopePath(scopes: ScopeDto[], scopeId: string): ScopeDto[] {
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
  return ancestorIds(scopes, scopeId)
    .slice(1)
    .toReversed()
    .flatMap((id) => {
      const scope = byId.get(id);
      return scope === undefined ? [] : [scope];
    });
}
