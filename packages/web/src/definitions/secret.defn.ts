import * as z from "zod";

import {
  GrantHistoryPage,
  GrantRecipient,
  GrantRecipientRef,
} from "@/definitions/grant.defn";
import { ScopeActor } from "@/definitions/scope.defn";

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
  recipient: GrantRecipientRef,
  isWebhook: z.boolean(),
  agentCount: z.number().int().nullable(),
  grantedBy: ScopeActor.nullable(),
  grantedAt: z.date(),
});
export type SecretGrantDto = z.infer<typeof SecretGrantDto>;

export const SecretDto = z.object({
  id: SecretId,
  key: z.string(),
  description: z.string(),
  declaredBy: GrantRecipientRef.nullable(),
  valueSetAt: z.date().nullable(),
  grants: z.array(SecretGrantDto),
  triggerNames: z.array(z.string()),
  createdAt: z.date(),
});
export type SecretDto = z.infer<typeof SecretDto>;

export const SecretListDto = z.object({ secrets: z.array(SecretDto) });
export type SecretListDto = z.infer<typeof SecretListDto>;

export const SecretRef = z.object({ secretId: SecretId });
export type SecretRef = z.infer<typeof SecretRef>;

export const SecretHistoryQuery = SecretRef.extend({ page: GrantHistoryPage });

export const SecretCreateInput = z.object({
  key: SecretKey,
  description: SecretDescription,
});
export type SecretCreateInput = z.infer<typeof SecretCreateInput>;

export const SecretUpdateInput = SecretRef.extend({
  description: SecretDescription,
});
export type SecretUpdateInput = z.infer<typeof SecretUpdateInput>;

export const SecretGrantInput = SecretRef.extend({
  recipients: z.array(GrantRecipient).min(1).max(200),
});
export type SecretGrantInput = z.infer<typeof SecretGrantInput>;

export const SecretRevokeInput = SecretRef.extend({ grantId: z.uuid() });
export type SecretRevokeInput = z.infer<typeof SecretRevokeInput>;

export const SecretSetValueInput = SecretRef.extend({ value: SecretValue });
export type SecretSetValueInput = z.infer<typeof SecretSetValueInput>;
