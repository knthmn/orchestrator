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
  ownerIds: readonly string[];
  agents: ReadonlyMap<string, RoutedAgent>;
};

export type Route =
  | { type: "agent"; agentId: string }
  | { type: "unknown sender" }
  | { type: "not owned" }
  | { type: "no receiver"; reason?: "archived" };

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

export function chainOwners(
  chain: readonly string[],
  owners: readonly OwnerRow[],
): string[] {
  return chain.flatMap((ref) => {
    const owner = owners.find((row) => row.objectRef === ref);
    return owner === undefined ? [] : [owner.agentId];
  });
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
    const { eventAgentId } = input.integration;
    const agent = active(eventAgentId);
    if (agent !== undefined) return { type: "agent", agentId: agent.id };
    return eventAgentId !== null && input.agents.has(eventAgentId)
      ? { type: "no receiver", reason: "archived" }
      : { type: "no receiver" };
  };
  const owner =
    input.known || input.ownersForAnySender === true
      ? input.ownerIds
          .map((id) => input.agents.get(id))
          .find(
            (agent) =>
              agent !== undefined && !ownerSkipped(agent, input.usable),
          )
      : undefined;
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
  return { type: "agent", agentId: owner.id };
}
