import type { AgentEvent, InputEntry } from "@earendil-works/pi-durable";
import * as z from "zod";

export const AGENT_MESSAGE_MAX_LENGTH = 100_000;

export const AgentSessionId = z.uuid();
export type AgentSessionId = z.infer<typeof AgentSessionId>;

export const AgentSessionDto = z.object({ id: AgentSessionId });
export type AgentSessionDto = z.infer<typeof AgentSessionDto>;

export const AgentSessionEventsInput = z.object({ sessionId: AgentSessionId });
export type AgentSessionEventsInput = z.infer<typeof AgentSessionEventsInput>;

export const AgentSessionSendInput = z.object({
  sessionId: AgentSessionId,
  content: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_LENGTH),
  requestId: z.string().min(1).max(200).optional(),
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

/** The inputs waiting in the inbox, sent after each change of the inbox. */
type QueueEvent = { type: "queue"; items: QueuedInput[] };

export type AgentSessionEvent = AgentEvent | QueueEvent;

/**
 * One commit's agent events, as pi-durable's `watchEvents` reports them, then
 * a `queue` event when the batch has a snapshot or an inbox change.
 */
export const AgentSessionEventBatch = z.array(z.custom<AgentSessionEvent>());
export type AgentSessionEventBatch = z.infer<typeof AgentSessionEventBatch>;
