export function integrationBinding<
  T extends {
    agentId: string | null;
    scopeId: string;
    includeDescendants: boolean;
  },
>(rows: readonly T[]) {
  const agents = new Map<string, T>();
  const scopes = new Map<string, T>();
  for (const row of rows) {
    if (row.agentId === null) scopes.set(row.scopeId, row);
    else agents.set(row.agentId, row);
  }
  return (lineage: readonly string[], agentId?: string) => {
    const personal = agentId ? agents.get(agentId) : undefined;
    const nearest =
      personal && lineage.includes(personal.scopeId)
        ? personal
        : scopes.get(lineage.find((id) => scopes.has(id)) ?? "");
    const effective =
      nearest && (nearest.scopeId === lineage[0] || nearest.includeDescendants)
        ? nearest
        : undefined;
    return { nearest, effective };
  };
}
