import type { EntryId } from "@earendil-works/pi-durable";
import { type Dispatch, type SetStateAction, useCallback, useRef } from "react";

import {
  type ChatState,
  prependHistory,
} from "@/components/agent-chat/chatState";
import type { ConversationHistory } from "@/definitions/agentSession.defn";

export function useEarlierEntries(
  state: ChatState,
  setState: Dispatch<SetStateAction<ChatState>>,
  load: (before: number) => Promise<ConversationHistory>,
): () => Promise<void> {
  const loading = useRef<EntryId | undefined>(undefined);
  const before = state.entries[0]?.id;
  const { hasEarlier } = state;
  return useCallback(async () => {
    if (!hasEarlier || before === undefined) return;
    if (loading.current === before) return;
    loading.current = before;
    try {
      const history = await load(before);
      setState((next) => prependHistory(next, before, history));
    } finally {
      loading.current = undefined;
    }
  }, [before, hasEarlier, load, setState]);
}
