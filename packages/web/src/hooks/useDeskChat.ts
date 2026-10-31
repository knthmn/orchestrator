import { useCallback, useEffect, useState } from "react";

import {
  applyBatch,
  type ChatState,
  initialChatState,
} from "@/components/agent-chat/chatState";
import type { AgentName } from "@/definitions/desk.defn";
import { client } from "@/lib/orpc";

/** A message this page sent that the desk has not shown yet. */
export type PendingMessage = {
  requestId: string;
  text: string;
  submissionId: number | undefined;
  failed: boolean;
};

export type DeskChat = {
  state: ChatState;
  /** False while the event stream is down and the hook connects again. */
  connected: boolean;
  pending: PendingMessage[];
  send: (text: string) => void;
  /** Send a message that failed again, with the same request ID. */
  retry: (requestId: string) => void;
  /** Stop the current answer. Resolves to the text of the user's own queued messages it withdrew. */
  stop: () => Promise<string[]>;
};

const RECONNECT_DELAYS_MS = [500, 1000, 2000, 5000, 10_000];

/** Follow an agent's desk: its conversation, the answer being written and its queue. */
export function useDeskChat(agent: AgentName, userId: string): DeskChat {
  const [state, setState] = useState(initialChatState);
  const [connected, setConnected] = useState(true);
  const [pending, setPending] = useState<PendingMessage[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let failures = 0;
      while (!signal.aborted) {
        try {
          const batches = await client.desks.events({ agent }, { signal });
          for await (const batch of batches) {
            if (batch.some((event) => event.type === "snapshot")) {
              failures = 0;
              setConnected(true);
              setPending((messages) =>
                messages.filter(
                  (message) => message.submissionId === undefined,
                ),
              );
            }
            setState((current) => applyBatch(current, batch));
          }
        } catch {
          if (signal.aborted) return;
        }
        if (signal.aborted) return;
        setConnected(false);
        const delay =
          RECONNECT_DELAYS_MS[
            Math.min(failures, RECONNECT_DELAYS_MS.length - 1)
          ];
        failures++;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    })();
    return () => {
      controller.abort();
    };
  }, [agent]);

  const deliver = useCallback(
    (requestId: string, text: string) => {
      setPending((messages) =>
        messages.map((message) =>
          message.requestId === requestId
            ? { ...message, failed: false }
            : message,
        ),
      );
      client.desks.send({ agent, content: text, requestId }).then(
        ({ submissionId }) => {
          setPending((messages) =>
            messages.map((message) =>
              message.requestId === requestId
                ? { ...message, submissionId }
                : message,
            ),
          );
        },
        () => {
          setPending((messages) =>
            messages.map((message) =>
              message.requestId === requestId
                ? { ...message, failed: true }
                : message,
            ),
          );
        },
      );
    },
    [agent],
  );

  const send = useCallback(
    (text: string) => {
      const requestId = crypto.randomUUID();
      setPending((messages) => [
        ...messages,
        { requestId, text, submissionId: undefined, failed: false },
      ]);
      deliver(requestId, text);
    },
    [deliver],
  );

  const retry = useCallback(
    (requestId: string) => {
      const message = pending.find((item) => item.requestId === requestId);
      if (message !== undefined) deliver(requestId, message.text);
    },
    [deliver, pending],
  );

  const stop = useCallback(async () => {
    const { withdrawn } = await client.desks.stop({ agent });
    return withdrawn
      .filter((item) => item.data?.from.userId === userId)
      .map((item) => item.text);
  }, [agent, userId]);

  const shown = new Set([
    ...state.seenSubmissions,
    ...state.queue.map((item) => item.submissionId),
  ]);
  const unseen = pending.filter(
    (message) =>
      message.submissionId === undefined || !shown.has(message.submissionId),
  );

  return { state, connected, pending: unseen, send, retry, stop };
}
