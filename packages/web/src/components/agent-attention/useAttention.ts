import { useQuery } from "@tanstack/react-query";

import { orpc } from "@/lib/orpc";

const ATTENTION_REFRESH_MS = 5_000;

export function useAttention() {
  return useQuery({
    ...orpc.desks.attention.queryOptions(),
    refetchInterval: ATTENTION_REFRESH_MS,
  });
}

export function useAgentAttention(agentId: string) {
  return useQuery({
    ...orpc.desks.agentAttention.queryOptions({ input: { agentId } }),
    refetchInterval: ATTENTION_REFRESH_MS,
  });
}
