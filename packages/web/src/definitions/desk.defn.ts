import type { AgentEvent } from "@earendil-works/pi-durable";
import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import {
  AGENT_MESSAGE_MAX_LENGTH,
  AgentSessionSendDto,
} from "@/definitions/agentSession.defn";

/** Entry kind of a message placed on a desk. */
export const DESK_MESSAGE_KIND = "desk.message";

export const SEND_MESSAGE_TOOL = "send_message";

export const DeskMessageSender = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), userId: z.string(), name: z.string() }),
  z.object({
    type: z.literal("agent"),
    agentId: AgentId,
    slug: z.string(),
    name: z.string(),
  }),
  z.object({
    type: z.literal("trigger"),
    triggerId: z.string(),
    name: z.string(),
  }),
]);
export type DeskMessageSender = z.infer<typeof DeskMessageSender>;

/** Data of a `desk.message` entry. The model sees `prefix`, a blank line, and the message text. */
export const DeskMessageData = z.object({
  from: DeskMessageSender,
  sentAt: z.iso.datetime(),
  prefix: z.string().optional(),
});
export type DeskMessageData = z.infer<typeof DeskMessageData>;

export function withoutPrefix(
  text: string,
  prefix: string | undefined,
): string {
  if (prefix === undefined) return text;
  const head = `${prefix}\n\n`;
  return text.startsWith(head) ? text.slice(head.length) : text;
}

export const DeskRef = z.object({ agentId: AgentId });
export type DeskRef = z.infer<typeof DeskRef>;

export const DeskSendInput = DeskRef.extend({
  content: z.string().trim().min(1).max(AGENT_MESSAGE_MAX_LENGTH),
  requestId: z.string().min(1).max(200),
});
export type DeskSendInput = z.infer<typeof DeskSendInput>;

export const DeskSendDto = AgentSessionSendDto;
export type DeskSendDto = z.infer<typeof DeskSendDto>;

/** A message that waits on the desk for the agent's next turn. */
export const DeskQueuedMessage = z.object({
  submissionId: z.number(),
  text: z.string(),
  data: DeskMessageData.optional(),
});
export type DeskQueuedMessage = z.infer<typeof DeskQueuedMessage>;

/** The queued messages that a stop withdrew. */
export const DeskStopDto = z.object({ withdrawn: z.array(DeskQueuedMessage) });
export type DeskStopDto = z.infer<typeof DeskStopDto>;

/** The messages waiting on the desk, sent after each change of the queue. */
export type DeskQueueEvent = { type: "queue"; items: DeskQueuedMessage[] };

export type DeskEvent = AgentEvent | DeskQueueEvent;

/** One commit's events: the agent events, then the queue when it changed. */
export const DeskEventBatch = z.array(z.custom<DeskEvent>());
export type DeskEventBatch = z.infer<typeof DeskEventBatch>;
