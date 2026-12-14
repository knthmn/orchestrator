import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { scopeTree } from "@/lib/scopeTree";

type Connection = Pick<
  IntegrationDto,
  "id" | "scopeId" | "kind" | "agent" | "includeDescendants"
>;

export function effectiveConnectionScopes<
  T extends Pick<ScopeDto, "id" | "parentId" | "name">,
>(
  integration: Connection,
  integrations: readonly Connection[],
  scopes: T[],
): T[] {
  if (integration.agent !== null) return [];
  const connections = new Map(
    integrations
      .filter((row) => row.kind === integration.kind && row.agent === null)
      .map((row) => [row.scopeId, row.id]),
  );
  const effective = new Set<string>();
  return scopeTree(scopes).flatMap(({ scope }) => {
    const direct = connections.get(scope.id);
    if (
      direct === integration.id ||
      (integration.includeDescendants &&
        direct === undefined &&
        scope.parentId !== null &&
        effective.has(scope.parentId))
    ) {
      effective.add(scope.id);
      return [scope];
    }
    return [];
  });
}
