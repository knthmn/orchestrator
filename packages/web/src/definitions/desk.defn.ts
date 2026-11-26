import type { AgentEvent } from "@earendil-works/pi-durable";
import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import {
  AGENT_MESSAGE_MAX_LENGTH,
  AgentSessionSendDto,
  type InputDelivery,
} from "@/definitions/agentSession.defn";
import {
  ATTACHMENTS_PER_MESSAGE,
  AttachmentDto,
  AttachmentId,
} from "@/definitions/attachment.defn";
import { ExternalUser } from "@/definitions/integration.defn";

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
    actingFor: z
      .object({ userId: z.string(), name: z.string() })
      .exactOptional(),
  }),
  z.object({
    type: z.literal("trigger"),
    triggerId: z.string(),
    name: z.string(),
  }),
  z.object({
    type: z.literal("external"),
    integrationId: z.string(),
    triggerId: z.string(),
    kind: z.string(),
    externalUser: ExternalUser,
    human: z.object({ userId: z.string(), name: z.string() }).exactOptional(),
    objectRef: z.string(),
    eventKind: z.string(),
  }),
]);
export type DeskMessageSender = z.infer<typeof DeskMessageSender>;

export const MessageId = z.string().regex(/^m[1-9]\d{0,15}$/);
export type MessageId = z.infer<typeof MessageId>;

export function formatMessageId(id: number): MessageId {
  return `m${String(id)}`;
}

export function parseMessageId(id: string): number | undefined {
  return MessageId.safeParse(id).success ? Number(id.slice(1)) : undefined;
}

export const QuotedMessage = z.object({
  id: MessageId,
  from: DeskMessageSender,
  sentAt: z.iso.datetime(),
  text: z.string(),
  attachments: z.array(AttachmentDto).exactOptional(),
  quotedIn: MessageId.exactOptional(),
});
export type QuotedMessage = z.infer<typeof QuotedMessage>;

export const QuestionId = z.string().regex(/^q[1-9]\d{0,15}$/);
export type QuestionId = z.infer<typeof QuestionId>;

export const AnsweredQuestion = z.object({
  id: QuestionId,
  question: z.string(),
});
export type AnsweredQuestion = z.infer<typeof AnsweredQuestion>;

export const DeskMessageData = z.object({
  id: MessageId.optional(),
  answers: AnsweredQuestion.optional(),
  from: DeskMessageSender,
  sentAt: z.iso.datetime(),
  text: z.string().optional(),
  quotes: z.array(QuotedMessage).optional(),
  attachments: z.array(AttachmentDto).optional(),
  prefix: z.string().optional(),
});
export type DeskMessageData = z.infer<typeof DeskMessageData>;

export function messageBody(
  text: string,
  data: DeskMessageData | undefined,
): string {
  return data?.text ?? withoutPrefix(text, data?.prefix);
}

function withoutPrefix(text: string, prefix: string | undefined): string {
  if (prefix === undefined) return text;
  const head = `${prefix}\n\n`;
  return text.startsWith(head) ? text.slice(head.length) : text;
}

export const DeskRef = z.object({ agentId: AgentId });
export type DeskRef = z.infer<typeof DeskRef>;

export const DeskDelivery = z.enum([
  "steer",
  "followUp",
]) satisfies z.ZodType<InputDelivery>;
export type DeskDelivery = z.infer<typeof DeskDelivery>;

export const DeskSendInput = DeskRef.extend({
  content: z.string().trim().max(AGENT_MESSAGE_MAX_LENGTH),
  delivery: DeskDelivery.default("steer"),
  answers: QuestionId.optional(),
  requestId: z.string().min(1).max(200),
  attachmentIds: z
    .array(AttachmentId)
    .max(ATTACHMENTS_PER_MESSAGE)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "Attach each file once",
    })
    .default([]),
})
  .refine((input) => input.content !== "" || input.attachmentIds.length > 0, {
    message: "Write a message or attach a file",
    path: ["content"],
  })
  .refine((input) => input.answers === undefined || input.content !== "", {
    message: "Write an answer",
    path: ["content"],
  });
export type DeskSendInput = z.infer<typeof DeskSendInput>;

export const DeskSendDto = AgentSessionSendDto;
export type DeskSendDto = z.infer<typeof DeskSendDto>;

/** A message that waits on the desk until the agent reads it. */
export const DeskQueuedMessage = z.object({
  submissionId: z.number(),
  text: z.string(),
  delivery: DeskDelivery,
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
