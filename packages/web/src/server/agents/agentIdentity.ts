export type AgentIdentity = {
  address: string;
  name: string;
  scope: string;
  scope_name: string;
};

type ScopeNames = Pick<{ slug: string; name: string }, "slug" | "name">;

export function agentIdentity(
  agent: { address: string; name: string; scopeId: string },
  scopes: ReadonlyMap<string, ScopeNames>,
): AgentIdentity {
  const scope = scopes.get(agent.scopeId);
  return {
    address: `#${agent.address}`,
    name: agent.name,
    scope: scope?.slug ?? "",
    scope_name: scope?.name ?? "",
  };
}

export function agentToken(
  agent: { address: string; name: string; scopeId: string },
  scopes: ReadonlyMap<string, ScopeNames>,
): string {
  const slug = scopes.get(agent.scopeId)?.slug;
  return `${agent.name} (#${agent.address}${slug === undefined ? "" : `, @${slug}`})`;
}

export function agentLabel(
  name: string,
  scopeName: string | undefined,
): string {
  return scopeName === undefined || scopeName === ""
    ? name
    : `${scopeName} / ${name}`;
}

export function scopesById<T extends { id: string }>(
  rows: readonly T[],
): Map<string, T> {
  return new Map(rows.map((row) => [row.id, row]));
}

export async function agentTokens(deps: {
  agents: {
    listAll(): Promise<
      { id: string; address: string; name: string; scopeId: string }[]
    >;
  };
  scopes: { list(): Promise<{ id: string; slug: string; name: string }[]> };
}): Promise<Map<string, string>> {
  const [all, scopeRows] = await Promise.all([
    deps.agents.listAll(),
    deps.scopes.list(),
  ]);
  const byId = scopesById(scopeRows);
  return new Map(all.map((agent) => [agent.id, agentToken(agent, byId)]));
}

export function actorText(
  actor: { kind: string; id: string; name: string } | null | undefined,
  tokens: ReadonlyMap<string, string>,
): string {
  if (actor === null || actor === undefined) return "unknown";
  return actor.kind === "agent"
    ? (tokens.get(actor.id) ?? actor.name)
    : actor.name;
}
