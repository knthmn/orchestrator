import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { AttachmentDto } from "@/definitions/attachment.defn";
import { MessageId } from "@/definitions/desk.defn";

export const MessageParty = z.object({
  type: z.enum(["user", "agent", "trigger", "external"]),
  id: z.string(),
  name: z.string(),
  actingFor: z.string().optional(),
  integration: z.string().optional(),
  known: z.boolean().optional(),
});
export type MessageParty = z.infer<typeof MessageParty>;

export const MessageLogQuoteDto = z.object({
  id: MessageId,
  from: MessageParty,
  sentAt: z.date(),
  text: z.string(),
  attachments: z.array(AttachmentDto).optional(),
  quotedIn: MessageId.optional(),
});
export type MessageLogQuoteDto = z.infer<typeof MessageLogQuoteDto>;

export const MessageLogEntryDto = z.object({
  id: z.string(),
  messageId: MessageId.optional(),
  time: z.date(),
  from: MessageParty,
  to: MessageParty,
  agentId: AgentId,
  text: z.string(),
  attachments: z.array(AttachmentDto).optional(),
  quotes: z.array(MessageLogQuoteDto),
});
export type MessageLogEntryDto = z.infer<typeof MessageLogEntryDto>;

export const MESSAGE_LOG_PAGE_SIZE = 50;

export const MessageSenderKind = z.enum([
  "user",
  "agent",
  "trigger",
  "external",
]);
export type MessageSenderKind = z.infer<typeof MessageSenderKind>;

export const MessageLogQuery = z.object({
  agentId: AgentId.optional(),
  agentIds: z.array(AgentId).max(200).optional(),
  scopeIds: z.array(z.uuid()).max(500).optional(),
  senderKinds: z.array(MessageSenderKind).max(4).optional(),
  from: z.date().optional(),
  to: z.date().optional(),
  search: z.string().max(1000).optional(),
  before: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(200).default(MESSAGE_LOG_PAGE_SIZE),
});
export type MessageLogQuery = z.input<typeof MessageLogQuery>;

export const MessageLogDto = z.object({
  entries: z.array(MessageLogEntryDto),
  next: z.string().nullable(),
});
export type MessageLogDto = z.infer<typeof MessageLogDto>;
