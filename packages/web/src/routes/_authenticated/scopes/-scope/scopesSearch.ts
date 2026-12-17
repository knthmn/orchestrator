import * as z from "zod";

export const ScopesSearch = z.object({
  historyPage: z.number().int().min(0).max(1000000).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  archived: z.boolean().optional().catch(undefined),
  org: z.boolean().optional().catch(undefined),
});
export type ScopesSearchParams = z.infer<typeof ScopesSearch>;
