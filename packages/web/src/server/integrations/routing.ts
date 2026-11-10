import { effectiveDefault } from "@/lib/scopeTree";
import type { ScopeRow } from "@/server/services/ScopeService";

type RoutedAgent = { id: string; scopeId: string; archivedAt: Date | null };

export type RouteInput = {
  integration: {
    agentId: string | null;
    scopeId: string;
    allowUnknownSenders: boolean;
  };
  known: boolean;
  mention: boolean;
  ownedOnly: boolean;
  owner: RoutedAgent | undefined;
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
}): string[] {
  return [
    event.objectRef,
    ...(event.parentRef === undefined ? [] : [event.parentRef]),
    ...(event.ancestorRefs ?? []),
  ];
}

export function nearestOwner(
  chain: readonly string[],
  owners: readonly { objectRef: string; agentId: string }[],
): string | undefined {
  for (const ref of chain) {
    const owner = owners.find((row) => row.objectRef === ref);
    if (owner !== undefined) return owner.agentId;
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
  if (!input.known && !input.integration.allowUnknownSenders) {
    return { type: "unknown sender" };
  }
  if (
    input.ownedOnly &&
    !input.mention &&
    (!input.known || input.owner === undefined)
  ) {
    return { type: "not owned" };
  }
  if (!input.known || input.mention || input.owner === undefined) {
    return fallback();
  }
  if (input.owner.archivedAt === null) {
    return { type: "agent", agentId: input.owner.id };
  }
  const inherited = effectiveDefault(
    input.scopes,
    input.owner.scopeId,
  )?.agentId;
  const heir =
    inherited === undefined ? undefined : input.agents.get(inherited);
  return heir === undefined || heir.archivedAt !== null
    ? fallback()
    : { type: "agent", agentId: heir.id };
}
