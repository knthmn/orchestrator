import * as z from "zod";

export const INTEGRATION_FIELD_MAX_LENGTH = 200;
export const INTEGRATION_EVENTS_MAX = 100;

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
  kind: Field,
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
  handlers: z.array(IntegrationHandlerDto),
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
  createdAt: z.date(),
});
export type IntegrationDto = z.infer<typeof IntegrationDto>;
