import type { ScopeDto } from "@/definitions/scope.defn";
import { sortedScopes } from "@/lib/scopes";

export function managersOf<
  T extends {
    name: string;
    scopeId: string;
    managesScope: boolean;
    archivedAt: Date | null;
  },
>(scopeId: string, agents: T[]): T[] {
  return agents
    .filter(
      (agent) =>
        agent.managesScope &&
        agent.archivedAt === null &&
        agent.scopeId === scopeId,
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

export function filterScopes(scopes: ScopeDto[], query: string): ScopeDto[] {
  const needle = query.trim().toLocaleLowerCase();
  const sorted = sortedScopes(scopes);
  if (needle === "") return sorted;
  return sorted.filter(
    (scope) =>
      scope.name.toLocaleLowerCase().includes(needle) ||
      scope.slug.toLocaleLowerCase().includes(needle),
  );
}
