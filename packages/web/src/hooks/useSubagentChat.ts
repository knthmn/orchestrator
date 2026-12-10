import { ORPCError } from "@orpc/client";
import { useCallback, useEffect, useState } from "react";

import {
  applyUpdate,
  type ChatState,
  initialChatState,
} from "@/components/agent-chat/chatState";
import { useEarlierEntries } from "@/hooks/useEarlierEntries";
import { client } from "@/lib/orpc";

const RECONNECT_DELAY_MS = 2000;

export type SubagentChat = {
  state: ChatState;
  connected: boolean;
  missing: boolean;
  loadEarlier: () => Promise<void>;
};

export function useSubagentChat(
  agentId: string,
  conversationId: number,
): SubagentChat {
  const [state, setState] = useState(initialChatState);
  const [connected, setConnected] = useState(true);
  const [missing, setMissing] = useState(false);
  const loadHistory = useCallback(
    (before: number) =>
      client.desks.subagentHistory({ agentId, conversationId, before }),
    [agentId, conversationId],
  );
  const loadEarlier = useEarlierEntries(state, setState, loadHistory);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      while (!signal.aborted) {
        try {
          const updates = await client.desks.subagentUpdates(
            { agentId, conversationId },
            { signal },
          );
          for await (const update of updates) {
            if (update.reset) setConnected(true);
            setState((current) => applyUpdate(current, update));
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

  return { state, connected, missing, loadEarlier };
}
