import * as z from "zod";

import { OAuthAccountDto } from "@/definitions/oauth.defn";
import { ScopeId } from "@/definitions/scope.defn";

export const INTEGRATION_FIELD_MAX_LENGTH = 200;
export const INTEGRATION_EVENTS_MAX = 100;
export const INTEGRATION_ANCESTORS_MAX = 20;
export const CONFIG_VALUE_MAX_LENGTH = INTEGRATION_FIELD_MAX_LENGTH;
export const CONFIG_ROWS_MAX = 50;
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

const ConfigColumnDto = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string(),
});

const ConfigRows = z.array(
  z.object({
    values: z.record(z.string(), z.string()),
    labels: z.record(z.string(), z.string()),
  }),
);

export const IntegrationConfigChangeDto = z.object({
  id: z.string(),
  changedAt: z.date(),
  actor: z.object({
    type: z.enum(["agent", "person"]),
    id: z.string(),
    name: z.string(),
    linkable: z.boolean(),
  }),
  field: z.string(),
  label: z.string(),
  columns: z.array(z.string()),
  before: ConfigRows,
  after: ConfigRows,
});
export type IntegrationConfigChangeDto = z.infer<
  typeof IntegrationConfigChangeDto
>;

export const ConfigFieldDto = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string(),
  columns: z.array(ConfigColumnDto),
  maxRows: z.number(),
  rows: ConfigRows,
});
export type ConfigFieldDto = z.infer<typeof ConfigFieldDto>;

export const ConfigProblem = z.object({
  message: z.string(),
  field: z.string().optional(),
  row: z.number().optional(),
  column: z.string().optional(),
});
export type ConfigProblem = z.infer<typeof ConfigProblem>;

export const ConfigInput = z.record(
  z.string().max(64),
  z
    .array(
      z.record(z.string().max(64), z.string().max(CONFIG_VALUE_MAX_LENGTH)),
    )
    .max(CONFIG_ROWS_MAX),
);
export type ConfigInput = z.infer<typeof ConfigInput>;

const IntegrationAuthMode = z.enum(["token", "github_app", "oauth_account"]);

export const IntegrationCommandGrant = z.object({
  scopeId: ScopeId,
  includeDescendants: z.boolean(),
});
export type IntegrationCommandGrant = z.infer<typeof IntegrationCommandGrant>;

const IntegrationCommandGrantInput = IntegrationCommandGrant.extend({
  includeDescendants: z.boolean().default(false),
});

export const IntegrationAccessPreviewInput = z.object({
  integrationId: z.uuid().optional(),
  expectedAccess: z
    .object({
      authMode: IntegrationAuthMode,
      includeDescendants: z.boolean(),
      commandGrants: z.array(IntegrationCommandGrant).max(1000),
    })
    .optional(),
  scopeId: ScopeId,
  kind: z.string(),
  includeDescendants: z.boolean(),
  commandGrants: z.array(IntegrationCommandGrantInput).max(1000),
});
export type IntegrationAccessPreviewInput = z.infer<
  typeof IntegrationAccessPreviewInput
>;

export const IntegrationAccessPreview = z.object({
  revision: z.string(),
  gainedScopeIds: z.array(ScopeId),
  lostScopeIds: z.array(ScopeId),
  commandGainedScopeIds: z.array(ScopeId),
  commandLostScopeIds: z.array(ScopeId),
  commandRetainedScopeIds: z.array(ScopeId),
  shadowedScopeIds: z.array(ScopeId),
  blockedScopeIds: z.array(ScopeId),
  displacedAccess: z.array(
    z.object({
      scopeId: ScopeId,
      agentId: z.uuid().nullable(),
      agentName: z.string().nullable(),
      previous: z.object({
        id: z.uuid(),
        name: z.string(),
        command: z.boolean(),
      }),
      replacement: z
        .object({ name: z.string(), command: z.boolean() })
        .nullable(),
    }),
  ),
  agents: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      scopeId: ScopeId,
      nativeBefore: z.boolean(),
      nativeAfter: z.boolean(),
      commandBefore: z.boolean(),
      commandAfter: z.boolean(),
    }),
  ),
});
export type IntegrationAccessPreview = z.infer<typeof IntegrationAccessPreview>;

export const IntegrationDto = z.object({
  id: z.string(),
  scopeId: z.string(),
  kind: z.string(),
  kindName: z.string(),
  name: Field,
  authMode: IntegrationAuthMode,
  includeDescendants: z.boolean(),
  commandGrants: z.array(IntegrationCommandGrant),
  agent: z.object({ id: z.string(), name: z.string() }).nullable(),
  credential: z.object({ valueSet: z.boolean() }).nullable(),
  credentialDescription: z.string(),
  signingSecret: z
    .object({
      valueSet: z.boolean(),
      recorded: z.boolean(),
    })
    .nullable(),
  signingSecretDescription: z.string().nullable(),
  signingSecretIgnoredAt: z.date().nullable(),
  allowUnknownSenders: z.boolean(),
  configFields: z.array(ConfigFieldDto),
  configRevision: z.string(),
  hasConfigChanges: z.boolean(),
  scopeObjects: z.array(
    z.object({
      objectRef: z.string(),
      ownedAt: z.date(),
      scope: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
    }),
  ),
  handlers: z.array(IntegrationHandlerDto),
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
  account: OAuthAccountDto.nullable(),
  createdAt: z.date(),
});
export type IntegrationDto = z.infer<typeof IntegrationDto>;

export const IntegrationUnknownSendersInput = z.object({
  integrationId: z.uuid(),
  allow: z.boolean(),
});

export const RecentIntegrationAccountsInput = z.object({
  integrationId: z.uuid(),
});
export const RecentIntegrationAccountDto = z.object({
  id: Field,
  label: Field,
  handle: Field.nullable(),
});
export type RecentIntegrationAccountDto = z.infer<
  typeof RecentIntegrationAccountDto
>;
export const RecentIntegrationAccountsDto = z.object({
  accounts: z.array(RecentIntegrationAccountDto),
  windowDays: z.number(),
  messageLimit: z.number(),
});
export type RecentIntegrationAccountsDto = z.infer<
  typeof RecentIntegrationAccountsDto
>;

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
  configFields: z.array(ConfigFieldDto.omit({ rows: true })),
});
export type IntegrationKindDto = z.infer<typeof IntegrationKindDto>;

export const IntegrationRef = z.object({ integrationId: z.uuid() });

const connectionFields = {
  name: Field.optional(),
  authMode: IntegrationAuthMode.optional(),
  includeDescendants: z.boolean().optional(),
  commandGrants: z.array(IntegrationCommandGrantInput).max(1000).optional(),
  expectedAccessRevision: z.string().length(64).optional(),
  credentialValue: z.string().trim().min(1).max(32768).nullable().optional(),
  signingSecretValue: z.string().trim().min(1).max(8192).nullable().optional(),
};

export const IntegrationCreateInput = z.strictObject({
  scopeId: ScopeId,
  kind: z.string(),
  ...connectionFields,
  config: ConfigInput.optional(),
});
export type IntegrationCreateInput = z.infer<typeof IntegrationCreateInput>;

export const IntegrationConfigHistoryInput = z.object({
  integrationId: z.uuid(),
  beforeId: z.uuid().optional(),
});

export const IntegrationConfigHistoryPage = z.object({
  changes: z.array(IntegrationConfigChangeDto),
  nextBeforeId: z.uuid().nullable(),
});
export type IntegrationConfigHistoryPage = z.infer<
  typeof IntegrationConfigHistoryPage
>;

export const IntegrationUpdateInput = z.strictObject({
  integrationId: z.uuid(),
  ...connectionFields,
  config: ConfigInput.optional(),
  expectedConfigRevision: z.string().length(64).optional(),
});
export type IntegrationUpdateInput = z.infer<typeof IntegrationUpdateInput>;

export const COMMAND_KINDS: ReadonlySet<string> = new Set([
  "github",
  "notion",
  "oauth",
  "gitlab",
  "plane",
]);
