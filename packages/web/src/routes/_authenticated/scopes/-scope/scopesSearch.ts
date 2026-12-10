import * as z from "zod";

export const ScopesSearch = z.object({
  q: z.string().optional().catch(undefined),
  archived: z.boolean().optional().catch(undefined),
});
export type ScopesSearchParams = z.infer<typeof ScopesSearch>;
