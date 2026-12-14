import type { ScopeDto } from "@/definitions/scope.defn";

type TreeScope = Pick<ScopeDto, "id" | "parentId" | "name">;

export type ScopeNode<T extends TreeScope = ScopeDto> = {
  scope: T;
  depth: number;
  path: string[];
};

export function scopeTree<T extends TreeScope>(scopes: T[]): ScopeNode<T>[] {
  const children = new Map<string | null, T[]>();
  for (const scope of scopes) {
    const siblings = children.get(scope.parentId) ?? [];
    siblings.push(scope);
    children.set(scope.parentId, siblings);
  }
  const nodes: ScopeNode<T>[] = [];
  const visit = (parentId: string | null, depth: number, path: string[]) => {
    const siblings = (children.get(parentId) ?? []).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const scope of siblings) {
      const own = depth === 0 ? [] : [...path, scope.name];
      nodes.push({ scope, depth, path: own });
      visit(scope.id, depth + 1, own);
    }
  };
  visit(null, 0, []);
  return nodes;
}

export function ancestorIds(
  scopes: Pick<ScopeDto, "id" | "parentId">[],
  scopeId: string,
): string[] {
  const parents = new Map(scopes.map((scope) => [scope.id, scope.parentId]));
  const ids: string[] = [];
  for (
    let current: string | null | undefined = scopeId;
    current != null && parents.has(current) && !ids.includes(current);
    current = parents.get(current)
  ) {
    ids.push(current);
  }
  return ids;
}

export function isWithin(
  scopes: Pick<ScopeDto, "id" | "parentId">[],
  scopeId: string,
  ancestorId: string,
): boolean {
  return ancestorIds(scopes, scopeId).includes(ancestorId);
}

export function scopeIdsForSlugs(
  scopes: Pick<ScopeDto, "id" | "slug">[],
  slugs: readonly string[],
): string[] {
  const ids = new Map(scopes.map((scope) => [scope.slug, scope.id]));
  return slugs.flatMap((slug) => {
    const id = ids.get(slug);
    return id === undefined ? [] : [id];
  });
}

export function scopeSlugList(
  scopes: Pick<ScopeDto, "id" | "slug">[],
  ids: readonly string[],
): string[] {
  const slugs = new Map(scopes.map((scope) => [scope.id, scope.slug]));
  return ids.flatMap((id) => {
    const slug = slugs.get(id);
    return slug === undefined ? [] : [slug];
  });
}

export function scopesWithin(
  scopes: Pick<ScopeDto, "id" | "parentId">[],
  ids: readonly string[],
): Set<string> {
  const children = new Map<string, string[]>();
  for (const scope of scopes) {
    if (scope.parentId === null) continue;
    const list = children.get(scope.parentId) ?? [];
    list.push(scope.id);
    children.set(scope.parentId, list);
  }
  const within = new Set(ids);
  for (const id of within) {
    for (const child of children.get(id) ?? []) within.add(child);
  }
  return within;
}

export function scopeFilterIds(
  scopes: Pick<ScopeDto, "id" | "parentId" | "slug">[],
  slugs: readonly string[] | undefined,
): Set<string> | undefined {
  if (slugs === undefined || slugs.length === 0) return undefined;
  return scopesWithin(scopes, scopeIdsForSlugs(scopes, slugs));
}

export function scopeSlugs(
  scopes: { id: string; slug: string }[],
): Map<string, string> {
  return new Map(scopes.map((scope) => [scope.id, scope.slug]));
}

export function effectiveDefault<
  T extends Pick<ScopeDto, "id" | "parentId" | "defaultAgentId">,
>(scopes: T[], scopeId: string): { agentId: string; from: T } | undefined {
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
  for (const id of ancestorIds(scopes, scopeId)) {
    const scope = byId.get(id);
    if (scope !== undefined && scope.defaultAgentId !== null) {
      return { agentId: scope.defaultAgentId, from: scope };
    }
  }
  return undefined;
}

export function managesScope(
  agent: { managesScope: boolean; scopeId: string },
  scopes: Pick<ScopeDto, "id" | "parentId">[],
  scopeId: string,
): boolean {
  return agent.managesScope && isWithin(scopes, scopeId, agent.scopeId);
}
