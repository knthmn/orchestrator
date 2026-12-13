import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { ModelPoolId } from "@/definitions/modelPool.defn";

export const SUBAGENT_REPORT_KIND = "subagent.report";

export const SubagentReportData = z.object({
  name: z.string(),
  conversationId: z.number(),
  status: z.enum(["answered", "failed"]),
  reason: z.string().optional(),
  text: z.string(),
});
export type SubagentReportData = z.infer<typeof SubagentReportData>;

export const SubagentStatus = z.enum(["working", "idle", "failed"]);
export type SubagentStatus = z.infer<typeof SubagentStatus>;

export const SubagentDto = z.object({
  conversationId: z.number(),
  parentConversationId: z.number(),
  name: z.string(),
  poolId: ModelPoolId.nullable(),
  tools: z.array(z.string()),
  task: z.string(),
  status: SubagentStatus,
  spawnedAt: z.iso.datetime(),
});
export type SubagentDto = z.infer<typeof SubagentDto>;

export const SubagentListDto = z.object({ subagents: z.array(SubagentDto) });
export type SubagentListDto = z.infer<typeof SubagentListDto>;

export const SubagentRef = z.object({
  agentId: AgentId,
  conversationId: z.number().int().positive(),
});
export type SubagentRef = z.infer<typeof SubagentRef>;

export const SubagentHistoryInput = SubagentRef.extend({
  before: z.number().int().positive(),
});
export type SubagentHistoryInput = z.infer<typeof SubagentHistoryInput>;

export const SubagentUsageDto = z.object({
  parentTotalTokens: z.int().nonnegative(),
  subagents: z.array(
    z.object({
      conversationId: z.int().positive(),
      inputTokens: z.int().nonnegative(),
      outputTokens: z.int().nonnegative(),
      share: z.number().min(0).max(1).nullable(),
    }),
  ),
});
export type SubagentUsageDto = z.infer<typeof SubagentUsageDto>;
