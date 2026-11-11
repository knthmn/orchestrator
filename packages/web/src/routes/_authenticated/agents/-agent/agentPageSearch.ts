import * as z from "zod";

export const AgentPageSearch = z.object({
  subagent: z.number().int().positive().optional().catch(undefined),
});
