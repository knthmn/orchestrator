import { createContext, useContext } from "react";

import { useAgentLabels } from "@/components/agent/AgentName";

export const AgentNamesContext = createContext<ReturnType<
  typeof useAgentLabels
> | null>(null);
export function useCurrentAgentNames() {
  return useAgentLabels();
}
export function useAgentName(agentId: string, stamped: string): string {
  return useContext(AgentNamesContext)?.label(agentId) ?? stamped;
}
export function useAgentNames() {
  return useContext(AgentNamesContext);
}
