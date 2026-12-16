import { effectiveDefault } from "@/lib/scopeTree";
import type { ScopeRow } from "@/server/services/ScopeService";

type RoutedAgent = { id: string; scopeId: string; archivedAt: Date | null };

export type ObjectOwner =
  | { type: "agent"; agentId: string }
  | { type: "scope"; scopeId: string };

export type OwnerRow = {
  objectRef: string;
  agentId: string | null;
  scopeId: string | null;
};

export type RouteInput = {
  integration: {
    agentId: string | null;
    scopeId: string;
    allowUnknownSenders: boolean;
  };
  known: boolean;
  mention: boolean;
  ownedOnly: boolean;
  ownersForAnySender?: boolean;
  owner: ObjectOwner | undefined;
  scopes: Pick<ScopeRow, "id" | "parentId" | "defaultAgentId">[];
  agents: ReadonlyMap<string, RoutedAgent>;
};

export type Route =
  | { type: "agent"; agentId: string }
  | { type: "unknown sender" }
  | { type: "not owned" }
  | { type: "no receiver" };

export function ownerChain(event: {
  objectRef: string;
  parentRef?: string;
  ancestorRefs?: string[];
  ownedOnly?: boolean;
}): string[] {
  if (event.ownedOnly === true) return [event.objectRef];
  return [
    event.objectRef,
    ...(event.parentRef === undefined ? [] : [event.parentRef]),
    ...(event.ancestorRefs ?? []),
  ];
}

export function nearestOwner(
  chain: readonly string[],
  owners: readonly OwnerRow[],
): ObjectOwner | undefined {
  for (const ref of chain) {
    const owner = owners.find((row) => row.objectRef === ref);
    if (owner?.agentId != null)
      return { type: "agent", agentId: owner.agentId };
    if (owner?.scopeId != null)
      return { type: "scope", scopeId: owner.scopeId };
  }
  return undefined;
}

export function routeEvent(input: RouteInput): Route {
  const fallback = (): Route => {
    const agentId =
      input.integration.agentId ??
      effectiveDefault(input.scopes, input.integration.scopeId)?.agentId;
    return agentId === undefined
      ? { type: "no receiver" }
      : { type: "agent", agentId };
  };
  const active = (agentId: string | undefined): Route | undefined => {
    const agent = agentId === undefined ? undefined : input.agents.get(agentId);
    return agent === undefined || agent.archivedAt !== null
      ? undefined
      : { type: "agent", agentId: agent.id };
  };
  const owner =
    input.known || input.ownersForAnySender === true ? input.owner : undefined;
  if (
    !input.known &&
    owner === undefined &&
    !input.integration.allowUnknownSenders
  ) {
    return { type: "unknown sender" };
  }
  if (owner === undefined) {
    return input.ownedOnly && !input.mention
      ? { type: "not owned" }
      : fallback();
  }
  if (owner.type === "scope") {
    return (
      active(effectiveDefault(input.scopes, owner.scopeId)?.agentId) ??
      fallback()
    );
  }
  const agent = input.agents.get(owner.agentId);
  if (agent === undefined) return fallback();
  return (
    active(agent.id) ??
    active(effectiveDefault(input.scopes, agent.scopeId)?.agentId) ??
    fallback()
  );
}
