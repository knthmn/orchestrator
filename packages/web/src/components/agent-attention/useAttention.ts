import { useQuery } from "@tanstack/react-query";

import { ATTENTION_REFRESH_MS } from "@/definitions/attention.defn";
import { orpc } from "@/lib/orpc";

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
