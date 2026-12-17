type RoutedAgent = { id: string; archivedAt: Date | null };

export type OwnerRow = { objectRef: string; agentId: string };

export type RouteInput = {
  integration: {
    eventAgentId: string | null;
    allowUnknownSenders: boolean;
  };
  usable: ReadonlySet<string>;
  known: boolean;
  mention: boolean;
  ownedOnly: boolean;
  ownersForAnySender?: boolean;
  ownerId: string | undefined;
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
): string | undefined {
  for (const ref of chain) {
    const owner = owners.find((row) => row.objectRef === ref);
    if (owner !== undefined) return owner.agentId;
  }
  return undefined;
}

export function ownerSkipped(
  owner: RoutedAgent,
  usable: ReadonlySet<string>,
): boolean {
  return owner.archivedAt !== null || !usable.has(owner.id);
}

export function routeEvent(input: RouteInput): Route {
  const active = (
    agentId: string | null | undefined,
  ): RoutedAgent | undefined => {
    const agent = agentId == null ? undefined : input.agents.get(agentId);
    return agent === undefined || agent.archivedAt !== null ? undefined : agent;
  };
  const fallback = (): Route => {
    const agent = active(input.integration.eventAgentId);
    return agent === undefined
      ? { type: "no receiver" }
      : { type: "agent", agentId: agent.id };
  };
  const ownerId =
    input.known || input.ownersForAnySender === true
      ? input.ownerId
      : undefined;
  if (
    !input.known &&
    ownerId === undefined &&
    !input.integration.allowUnknownSenders
  ) {
    return { type: "unknown sender" };
  }
  if (ownerId === undefined) {
    return input.ownedOnly && !input.mention
      ? { type: "not owned" }
      : fallback();
  }
  const owner = input.agents.get(ownerId);
  if (owner === undefined || ownerSkipped(owner, input.usable))
    return fallback();
  return { type: "agent", agentId: owner.id };
}
