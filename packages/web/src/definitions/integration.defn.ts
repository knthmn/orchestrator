import * as z from "zod";

import { ScopeId } from "@/definitions/scope.defn";
import { SecretKey } from "@/definitions/secret.defn";

export const INTEGRATION_FIELD_MAX_LENGTH = 200;
export const INTEGRATION_EVENTS_MAX = 100;
export const INTEGRATION_ANCESTORS_MAX = 20;

const Field = z.string().trim().min(1).max(INTEGRATION_FIELD_MAX_LENGTH);

export const ExternalUser = z.object({
  id: Field,
  handle: Field.exactOptional(),
  displayName: Field.exactOptional(),
});
export type ExternalUser = z.infer<typeof ExternalUser>;

export const ExternalEvent = z.object({
  externalUser: ExternalUser,
  objectRef: Field,
  parentRef: Field.exactOptional(),
  kind: Field,
  mention: z.boolean().exactOptional(),
  human: z.object({ userId: z.string(), name: z.string() }).exactOptional(),
});
export type ExternalEvent = z.infer<typeof ExternalEvent>;

export const IntegrationHandlerDto = z.object({
  name: z.string(),
  type: z.enum(["webhook", "schedule"]),
  purpose: z.string(),
  triggerId: z.string().nullable(),
  webhookUrl: z.string().nullable(),
  paused: z.boolean(),
  lastRunAt: z.date().nullable(),
  lastRunStatus: z.string().nullable(),
});
export type IntegrationHandlerDto = z.infer<typeof IntegrationHandlerDto>;

export const IntegrationDto = z.object({
  id: z.string(),
  scopeId: z.string(),
  kind: z.string(),
  kindName: z.string(),
  agent: z
    .object({ id: z.string(), slug: z.string(), name: z.string() })
    .nullable(),
  credential: z
    .object({ key: z.string(), scopeId: z.string(), valueSet: z.boolean() })
    .nullable(),
  credentialDescription: z.string(),
  signingSecret: z
    .object({
      key: z.string(),
      scopeId: z.string(),
      valueSet: z.boolean(),
      recorded: z.boolean(),
    })
    .nullable(),
  signingSecretDescription: z.string().nullable(),
  signingSecretIgnoredAt: z.date().nullable(),
  allowUnknownSenders: z.boolean(),
  handlers: z.array(IntegrationHandlerDto),
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
  createdAt: z.date(),
});
export type IntegrationDto = z.infer<typeof IntegrationDto>;

export const IntegrationUnknownSendersInput = z.object({
  integrationId: z.uuid(),
  allow: z.boolean(),
});

export const ExternalIdentityRef = z.object({
  kind: z.string(),
  externalUserId: Field,
});
export type ExternalIdentityRef = z.infer<typeof ExternalIdentityRef>;

export const ExternalIdentityInput = ExternalIdentityRef.extend({
  handle: Field.exactOptional(),
});
export type ExternalIdentityInput = z.infer<typeof ExternalIdentityInput>;

export const ExternalIdentityDto = z.object({
  kind: z.string(),
  externalUserId: z.string(),
  handle: z.string().nullable(),
  user: z.object({ id: z.string(), name: z.string() }),
});
export type ExternalIdentityDto = z.infer<typeof ExternalIdentityDto>;

export const IntegrationKindDto = z.object({
  kind: z.string(),
  name: z.string(),
  credentialDescription: z.string(),
  signingSecretDescription: z.string().nullable(),
});
export type IntegrationKindDto = z.infer<typeof IntegrationKindDto>;

export const IntegrationRef = z.object({ integrationId: z.uuid() });

const SecretKeyChoice = SecretKey.nullable();

export const IntegrationCreateInput = z.object({
  scopeId: ScopeId,
  kind: z.string(),
  credentialKey: SecretKeyChoice,
  signingSecretKey: SecretKeyChoice,
});
export type IntegrationCreateInput = z.infer<typeof IntegrationCreateInput>;

export const IntegrationUpdateInput = z.object({
  integrationId: z.uuid(),
  credentialKey: SecretKeyChoice.optional(),
  signingSecretKey: SecretKeyChoice.optional(),
});
export type IntegrationUpdateInput = z.infer<typeof IntegrationUpdateInput>;
