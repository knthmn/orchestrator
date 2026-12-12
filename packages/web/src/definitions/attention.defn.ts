import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { ScopeId } from "@/definitions/scope.defn";

export const REQUIRE_ATTENTION_TOOL = "require_attention";
export const CLEAR_ATTENTION_TOOL = "clear_attention";
export const ATTENTION_REASON_MAX_LENGTH = 500;
export const ATTENTION_REFRESH_MS = 5_000;

export const AttentionDto = z.object({
  agentId: AgentId,
  reason: z.string(),
  since: z.date(),
  updatedAt: z.date(),
});
export type AttentionDto = z.infer<typeof AttentionDto>;

export const AttentionEntryDto = AttentionDto.extend({
  agentName: z.string(),
  scopeId: ScopeId,
  lastMessage: z.object({ text: z.string(), at: z.date() }).nullable(),
  lastReply: z.object({ name: z.string(), at: z.date() }).nullable(),
});
export type AttentionEntryDto = z.infer<typeof AttentionEntryDto>;

export const AttentionListDto = z.object({
  entries: z.array(AttentionEntryDto),
});
export type AttentionListDto = z.infer<typeof AttentionListDto>;
