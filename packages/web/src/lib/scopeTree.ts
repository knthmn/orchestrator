import type { ScopeDto } from "@/definitions/scope.defn";

export type ScopeNode = { scope: ScopeDto; depth: number; path: string[] };

export function scopeTree(scopes: ScopeDto[]): ScopeNode[] {
  const children = new Map<string | null, ScopeDto[]>();
  for (const scope of scopes) {
    const siblings = children.get(scope.parentId) ?? [];
    siblings.push(scope);
    children.set(scope.parentId, siblings);
  }
  const nodes: ScopeNode[] = [];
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

export function scopeOptionLabel({ scope, depth, path }: ScopeNode): string {
  const label = path.length === 0 ? scope.name : path.join(" / ");
  return `${"\u00a0\u00a0".repeat(depth)}${label}`;
}
