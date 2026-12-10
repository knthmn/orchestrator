import type {
  EntryRecord,
  InputEntry,
  LiveState,
} from "@earendil-works/pi-durable";
import * as z from "zod";

export const AGENT_MESSAGE_MAX_LENGTH = 100_000;

export const AgentSessionId = z.uuid();
export type AgentSessionId = z.infer<typeof AgentSessionId>;

export const AgentSessionDto = z.object({ id: AgentSessionId });
export type AgentSessionDto = z.infer<typeof AgentSessionDto>;

export const AgentSessionUpdatesInput = z.object({ sessionId: AgentSessionId });
export type AgentSessionUpdatesInput = z.infer<typeof AgentSessionUpdatesInput>;

export const RequestId = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.isWellFormed() && !value.includes("\u0000"), {
    message: "A request ID cannot contain NUL or a lone surrogate",
  });

export const AgentSessionSendInput = z.object({
  sessionId: AgentSessionId,
  content: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_LENGTH),
  requestId: RequestId.optional(),
});
export type AgentSessionSendInput = z.infer<typeof AgentSessionSendInput>;

export const AgentSessionSendDto = z.object({ submissionId: z.number() });
export type AgentSessionSendDto = z.infer<typeof AgentSessionSendDto>;

/** The text parts of a message's content, joined. */
export function contentText(
  content: string | readonly { type: string; text?: string }[],
): string {
  if (typeof content === "string") return content;
  return content
    .flatMap((part) =>
      part.type === "text" && part.text !== undefined ? [part.text] : [],
    )
    .join("");
}

export type InputDelivery = "steer" | "followUp";

/** An input that waits for the session's next run, with its text. */
export type QueuedInput = {
  submissionId: number;
  text: string;
  delivery: InputDelivery;
  entry?: InputEntry;
};

export type ChatLive = Pick<LiveState, "run" | "generation" | "runFailure">;

export type ConversationUpdate<Q> = {
  reset: boolean;
  replace: boolean;
  hasEarlier: boolean;
  entries: EntryRecord[];
  live: ChatLive;
  queue: Q[];
};

export type AgentSessionUpdate = ConversationUpdate<QueuedInput>;

export const AgentSessionUpdate = z.custom<AgentSessionUpdate>();

export type ConversationHistory = {
  entries: EntryRecord[];
  hasEarlier: boolean;
};

export const ConversationHistory = z.object({
  entries: z.array(z.custom<EntryRecord>()),
  hasEarlier: z.boolean(),
});
