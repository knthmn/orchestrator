import { ORPCError } from "@orpc/client";
import { useEffect, useState } from "react";

import {
  applyBatch,
  type ChatState,
  initialChatState,
} from "@/components/agent-chat/chatState";
import { client } from "@/lib/orpc";

const RECONNECT_DELAY_MS = 2000;

export type SubagentChat = {
  state: ChatState;
  connected: boolean;
  missing: boolean;
};

export function useSubagentChat(
  agentId: string,
  conversationId: number,
): SubagentChat {
  const [state, setState] = useState(initialChatState);
  const [connected, setConnected] = useState(true);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      while (!signal.aborted) {
        try {
          const batches = await client.desks.subagentEvents(
            { agentId, conversationId },
            { signal },
          );
          for await (const batch of batches) {
            if (batch.some((event) => event.type === "snapshot")) {
              setConnected(true);
            }
            setState((current) => applyBatch(current, batch));
          }
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof ORPCError && error.status === 404) {
            setMissing(true);
            return;
          }
        }
        if (signal.aborted) return;
        setConnected(false);
        await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
      }
    })();
    return () => {
      controller.abort();
    };
  }, [agentId, conversationId]);

  return { state, connected, missing };
}
