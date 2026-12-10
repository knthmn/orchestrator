import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";

import { orpc } from "@/lib/orpc";

export const AgentNamesContext = createContext<ReadonlyMap<string, string>>(
  new Map(),
);

export function useCurrentAgentNames(): ReadonlyMap<string, string> {
  const agents = useQuery(orpc.agents.list.queryOptions());
  const data = agents.data;
  return useMemo(
    () => new Map((data?.agents ?? []).map((agent) => [agent.id, agent.name])),
    [data],
  );
}

export function useAgentName(agentId: string, stamped: string): string {
  return useContext(AgentNamesContext).get(agentId) ?? stamped;
}

export function useAgentNames(): ReadonlyMap<string, string> {
  return useContext(AgentNamesContext);
}
