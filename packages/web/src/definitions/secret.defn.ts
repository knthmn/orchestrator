import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { ScopeId } from "@/definitions/scope.defn";

export const SECRET_KEY_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
export const SECRET_DESCRIPTION_MAX_LENGTH = 500;
export const SECRET_VALUE_MIN_LENGTH = 4;
export const SECRET_VALUE_MAX_LENGTH = 8192;
export const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const SecretId = z.uuid();
export type SecretId = z.infer<typeof SecretId>;

export const SecretKey = z.string().trim().regex(SECRET_KEY_PATTERN);
export type SecretKey = z.infer<typeof SecretKey>;

export const SecretDescription = z
  .string()
  .trim()
  .max(SECRET_DESCRIPTION_MAX_LENGTH);

export const SecretValue = z
  .string()
  .trim()
  .min(SECRET_VALUE_MIN_LENGTH)
  .max(SECRET_VALUE_MAX_LENGTH);

export const SecretGrantDto = z.object({
  id: z.uuid(),
  agentId: AgentId,
  grantedByAgentId: AgentId.nullable(),
  grantedByUserId: z.string().nullable(),
  grantedByName: z.string().nullable(),
  delegated: z.boolean(),
  grantedAt: z.date().nullable(),
});
export type SecretGrantDto = z.infer<typeof SecretGrantDto>;

export const SecretDto = z.object({
  id: SecretId,
  scopeId: ScopeId,
  key: z.string(),
  description: z.string(),
  includeChildScopes: z.boolean(),
  reachChangedBy: z.string().nullable(),
  reachChangedAt: z.date().nullable(),
  valueSetAt: z.date().nullable(),
  agentIds: z.array(AgentId),
  grants: z.array(SecretGrantDto),
  triggerNames: z.array(z.string()),
  createdAt: z.date(),
});
export type SecretDto = z.infer<typeof SecretDto>;

export const SecretListDto = z.object({ secrets: z.array(SecretDto) });
export type SecretListDto = z.infer<typeof SecretListDto>;

export const SecretRef = z.object({ secretId: SecretId });
export type SecretRef = z.infer<typeof SecretRef>;

export const SecretCreateInput = z.object({
  scopeId: ScopeId.optional(),
  previewToken: z.string().max(128).optional(),
  includeChildScopes: z.boolean().optional(),
  key: SecretKey,
  description: SecretDescription,
  agentIds: z.array(AgentId).max(200),
});
export type SecretCreateInput = z.infer<typeof SecretCreateInput>;

export const SecretUpdateInput = SecretRef.extend({
  includeChildScopes: z.boolean().optional(),
  previewToken: z.string().max(128).optional(),
  description: SecretDescription.optional(),
  grant: z.array(AgentId).max(200).optional(),
  revoke: z.array(AgentId).max(200).optional(),
});
export type SecretUpdateInput = z.infer<typeof SecretUpdateInput>;

export const SecretMoveInput = SecretRef.extend({ scopeId: ScopeId });
export type SecretMoveInput = z.infer<typeof SecretMoveInput>;

export const SecretSetValueInput = SecretRef.extend({ value: SecretValue });
export type SecretSetValueInput = z.infer<typeof SecretSetValueInput>;

export const SecretReachPreviewInput = SecretUpdateInput.pick({
  secretId: true,
  grant: true,
  revoke: true,
}).extend({ includeChildScopes: z.boolean() });
export type SecretReachPreviewInput = z.infer<typeof SecretReachPreviewInput>;
const triggerRecipient = z.object({
  id: z.uuid(),
  name: z.string(),
  scopeId: ScopeId,
});
export const SecretReachPreviewDto = z.object({
  previewToken: z.string(),
  eligibleScopeIds: z.array(ScopeId),
  gainedScopeIds: z.array(ScopeId),
  lostScopeIds: z.array(ScopeId),
  shadowedScopeIds: z.array(ScopeId),
  gainedAgentIds: z.array(AgentId),
  lostAgentIds: z.array(AgentId),
  retainedAgentIds: z.array(AgentId),
  lostTriggers: z.array(triggerRecipient),
  retainedTriggers: z.array(triggerRecipient),
});
export type SecretReachPreviewDto = z.infer<typeof SecretReachPreviewDto>;

export const SecretCreatePreviewInput = SecretCreateInput.pick({
  key: true,
  agentIds: true,
}).extend({ scopeId: ScopeId, includeChildScopes: z.boolean() });
export type SecretCreatePreviewInput = z.infer<typeof SecretCreatePreviewInput>;
export const SecretCreatePreviewDto = z.object({
  previewToken: z.string(),
  displacedAgentIds: z.array(AgentId),
});
export type SecretCreatePreviewDto = z.infer<typeof SecretCreatePreviewDto>;
