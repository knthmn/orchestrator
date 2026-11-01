import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";

export const MessageParty = z.object({
  type: z.enum(["user", "agent", "trigger"]),
  id: z.string(),
  name: z.string(),
});
export type MessageParty = z.infer<typeof MessageParty>;

export const MessageLogEntryDto = z.object({
  id: z.string(),
  time: z.date(),
  from: MessageParty,
  to: MessageParty,
  agentId: AgentId,
  text: z.string(),
});
export type MessageLogEntryDto = z.infer<typeof MessageLogEntryDto>;

export const MESSAGE_LOG_PAGE_SIZE = 50;

export const MessageLogQuery = z.object({
  agentId: AgentId.optional(),
  before: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(200).default(MESSAGE_LOG_PAGE_SIZE),
});
export type MessageLogQuery = z.input<typeof MessageLogQuery>;

export const MessageLogDto = z.object({
  entries: z.array(MessageLogEntryDto),
  next: z.string().nullable(),
});
export type MessageLogDto = z.infer<typeof MessageLogDto>;
