import type { AgentEvent } from "@earendil-works/pi-durable";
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

export const AgentSessionEventBatch = z.array(z.custom<AgentEvent>());
export type AgentSessionEventBatch = z.infer<typeof AgentSessionEventBatch>;
