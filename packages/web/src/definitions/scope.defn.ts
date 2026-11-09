import * as z from "zod";

export const SCOPE_NAME_MAX_LENGTH = 60;

export const ScopeId = z.uuid();
export type ScopeId = z.infer<typeof ScopeId>;

const ScopeName = z
  .string()
  .trim()
  .min(1)
  .max(SCOPE_NAME_MAX_LENGTH)
  .regex(/^[^\r\n]*$/);

export const ScopeDto = z.object({
  id: ScopeId,
  parentId: ScopeId.nullable(),
  slug: z.string(),
  name: z.string(),
  defaultAgentId: z.uuid().nullable(),
  createdAt: z.date(),
});
export type ScopeDto = z.infer<typeof ScopeDto>;

export const ScopeListDto = z.object({ scopes: z.array(ScopeDto) });
export type ScopeListDto = z.infer<typeof ScopeListDto>;

export const ScopeRef = z.object({ scopeId: ScopeId });
export type ScopeRef = z.infer<typeof ScopeRef>;

export const ScopeCreateInput = z.object({
  parentId: ScopeId,
  name: ScopeName,
});
export type ScopeCreateInput = z.infer<typeof ScopeCreateInput>;

export const ScopeRenameInput = ScopeRef.extend({ name: ScopeName });
export type ScopeRenameInput = z.infer<typeof ScopeRenameInput>;

export const ScopeDefaultAgentInput = ScopeRef.extend({
  agentId: z.uuid().nullable(),
});
export type ScopeDefaultAgentInput = z.infer<typeof ScopeDefaultAgentInput>;
