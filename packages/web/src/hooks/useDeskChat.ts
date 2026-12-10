import { ORPCError } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import {
  applyUpdate,
  type ChatState,
  deskMessageIds,
  initialChatState,
} from "@/components/agent-chat/chatState";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import type { DeskDelivery } from "@/definitions/desk.defn";
import { useEarlierEntries } from "@/hooks/useEarlierEntries";
import { client, orpc } from "@/lib/orpc";

/** A message this page sent that the desk has not shown yet. */
export type PendingMessage = {
  requestId: string;
  text: string;
  attachments: AttachmentDto[];
  delivery: DeskDelivery;
  submissionId: number | undefined;
  messageId: string | undefined;
  failed: boolean;
  archived: boolean;
};

export type DeskChat = {
  state: ChatState;
  /** False while the update stream is down and the hook connects again. */
  connected: boolean;
  loadEarlier: () => Promise<void>;
  pending: PendingMessage[];
  send: (
    text: string,
    attachments?: AttachmentDto[],
    delivery?: DeskDelivery,
  ) => void;
  /** Send a message that failed again, with the same request ID. */
  retry: (requestId: string) => void;
  /** Stop the current answer. Resolves to the user's own queued messages it withdrew. */
  stop: () => Promise<WithdrawnMessage[]>;
};

export type WithdrawnMessage = { text: string; attachments: AttachmentDto[] };

const RECONNECT_DELAYS_MS = [500, 1000, 2000, 5000, 10_000];

/** Follow an agent's desk: its conversation, the answer being written and its queue. */
export function useDeskChat(agentId: string, userId: string): DeskChat {
  const [state, setState] = useState(initialChatState);
  const [connected, setConnected] = useState(true);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const queryClient = useQueryClient();
  const loadHistory = useCallback(
    (before: number) => client.desks.history({ agentId, before }),
    [agentId],
  );
  const loadEarlier = useEarlierEntries(state, setState, loadHistory);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let failures = 0;
      while (!signal.aborted) {
        try {
          const updates = await client.desks.updates({ agentId }, { signal });
          for await (const update of updates) {
            if (update.reset) {
              failures = 0;
              setConnected(true);
              setPending((messages) =>
                messages.filter(
                  (message) => message.submissionId === undefined,
                ),
              );
            }
            setState((current) => applyUpdate(current, update));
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
  }, [agentId]);

  const deliver = useCallback(
    (
      requestId: string,
      text: string,
      attachments: AttachmentDto[],
      delivery: DeskDelivery,
    ) => {
      setPending((messages) =>
        messages.map((message) =>
          message.requestId === requestId
            ? { ...message, failed: false, archived: false }
            : message,
        ),
      );
      client.desks
        .send({
          agentId,
          content: text,
          requestId,
          attachmentIds: attachments.map((attachment) => attachment.id),
          delivery,
        })
        .then(
          ({ submissionId, messageId }) => {
            setPending((messages) =>
              messages.map((message) =>
                message.requestId === requestId
                  ? { ...message, submissionId, messageId }
                  : message,
              ),
            );
          },
          (error: unknown) => {
            const archived =
              error instanceof ORPCError && error.code === "AGENT_ARCHIVED";
            setPending((messages) =>
              messages.map((message) =>
                message.requestId === requestId
                  ? { ...message, failed: true, archived }
                  : message,
              ),
            );
            if (archived) {
              void queryClient.invalidateQueries({
                queryKey: orpc.agents.key(),
              });
            }
          },
        );
    },
    [agentId, queryClient],
  );

  const send = useCallback(
    (
      text: string,
      attachments: AttachmentDto[] = [],
      delivery: DeskDelivery = "steer",
    ) => {
      const requestId = crypto.randomUUID();
      setPending((messages) => [
        ...messages,
        {
          requestId,
          text,
          attachments,
          delivery,
          submissionId: undefined,
          messageId: undefined,
          failed: false,
          archived: false,
        },
      ]);
      deliver(requestId, text, attachments, delivery);
    },
    [deliver],
  );

  const retry = useCallback(
    (requestId: string) => {
      const message = pending.find((item) => item.requestId === requestId);
      if (message !== undefined) {
        deliver(requestId, message.text, message.attachments, message.delivery);
      }
    },
    [deliver, pending],
  );

  const stop = useCallback(async () => {
    const { withdrawn } = await client.desks.stop({ agentId });
    return withdrawn
      .filter(
        (item) =>
          item.data?.from.type === "user" && item.data.from.userId === userId,
      )
      .map((item) => ({
        text: item.text,
        attachments: item.data?.attachments ?? [],
      }));
  }, [agentId, userId]);

  const shown = new Set([
    ...state.seenSubmissions,
    ...state.queue.map((item) => item.submissionId),
  ]);
  const placed = new Set(deskMessageIds(state.entries));
  const unseen = pending.filter(
    (message) =>
      message.submissionId === undefined ||
      (!shown.has(message.submissionId) &&
        (message.messageId === undefined || !placed.has(message.messageId))),
  );

  return {
    state,
    connected,
    loadEarlier,
    pending: unseen,
    send,
    retry,
    stop,
  };
}
