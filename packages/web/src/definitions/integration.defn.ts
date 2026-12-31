import * as z from "zod";

import { AgentKind } from "@/definitions/agent.defn";
import {
  GrantHistoryPage,
  GrantLevel,
  AgentOrScopeRecipient,
  GrantRecipientRef,
} from "@/definitions/grant.defn";
import { OAuthAccountDto } from "@/definitions/oauth.defn";
import { ScopeActor, ScopeId } from "@/definitions/scope.defn";

export const INTEGRATION_FIELD_MAX_LENGTH = 200;
export const INTEGRATION_EVENTS_MAX = 100;
export const INTEGRATION_ANCESTORS_MAX = 20;
export const CONFIG_VALUE_MAX_LENGTH = INTEGRATION_FIELD_MAX_LENGTH;
export const CONFIG_ROWS_MAX = 50;
const Field = z.string().trim().min(1).max(INTEGRATION_FIELD_MAX_LENGTH);

export function freeConnectionName(taken: Iterable<string>, base: string) {
  return freeLowerName(
    new Set([...taken].map((name) => name.toLowerCase())),
    base,
  );
}

export function freeLowerName(lower: ReadonlySet<string>, base: string) {
  const fit = (suffix: string) =>
    base.slice(0, INTEGRATION_FIELD_MAX_LENGTH - suffix.length).trimEnd() +
    suffix;
  for (let number = 1; ; number++) {
    const name = fit(number === 1 ? "" : ` ${String(number)}`);
    if (!lower.has(name.toLowerCase())) return name;
  }
}

export const ExternalUser = z.object({
  id: Field,
  handle: Field.exactOptional(),
  displayName: Field.exactOptional(),
});
export type ExternalUser = z.infer<typeof ExternalUser>;

export const LinkedComment = z.object({
  link: z.string(),
  context: z.string(),
});

export const ExternalEvent = z.object({
  externalUser: ExternalUser,
  objectRef: Field,
  parentRef: Field.exactOptional(),
  kind: Field,
  mention: z.boolean().exactOptional(),
  linked: LinkedComment.exactOptional(),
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
  lastEventRejected: z.boolean(),
});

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
  fixedUrl: z.object({ origin: z.string().nullable() }).nullable(),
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

export const IntegrationGrantDto = z.object({
  id: z.uuid(),
  recipient: GrantRecipientRef,
  level: GrantLevel,
  agentCount: z.number().int().nullable(),
  grantedBy: ScopeActor.nullable(),
  grantedAt: z.date(),
});
export type IntegrationGrantDto = z.infer<typeof IntegrationGrantDto>;

export const IntegrationDto = z.object({
  id: z.string(),
  kind: z.string(),
  kindName: z.string(),
  name: Field,
  authMode: IntegrationAuthMode,
  grants: z.array(IntegrationGrantDto),
  eventAgent: z
    .object({ id: z.string(), name: z.string(), archived: z.boolean() })
    .nullable(),
  credential: z.object({ valueSet: z.boolean() }).nullable(),
  connectedAccount: z.string().nullable(),
  serviceHost: z.string().nullable(),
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

export const SuggestedAccountsInput = z.object({ kind: z.string() });
export const SuggestedAccountDto = z.object({
  id: Field,
  label: Field,
  handle: Field.nullable(),
  lastEventAt: z.date(),
});
export type SuggestedAccountDto = z.infer<typeof SuggestedAccountDto>;

export const ExternalIdentityRef = z.object({
  kind: z.string(),
  externalUserId: Field,
});
export type ExternalIdentityRef = z.infer<typeof ExternalIdentityRef>;

export const ExternalIdentityInput = ExternalIdentityRef.extend({
  handle: Field.exactOptional(),
}).refine(
  ({ externalUserId }) =>
    externalUserId.toLowerCase().length <= INTEGRATION_FIELD_MAX_LENGTH,
  { path: ["externalUserId"] },
);
export type ExternalIdentityInput = z.infer<typeof ExternalIdentityInput>;

export const ExternalIdentitySource = z.enum(["manual", "email", "signin"]);
export type ExternalIdentitySource = z.infer<typeof ExternalIdentitySource>;

export const ExternalIdentityDto = z.object({
  kind: z.string(),
  externalUserId: z.string(),
  handle: z.string().nullable(),
  source: ExternalIdentitySource,
  email: z.string().nullable(),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
});
export type ExternalIdentityDto = z.infer<typeof ExternalIdentityDto>;

export const LinkedAccountDto = ExternalIdentityDto.omit({ user: true }).extend(
  { linkedAt: z.date() },
);
export type LinkedAccountDto = z.infer<typeof LinkedAccountDto>;

export const PersonDto = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  accounts: z.array(LinkedAccountDto),
});
export type PersonDto = z.infer<typeof PersonDto>;

export const IntegrationKindDto = z.object({
  kind: z.string(),
  name: z.string(),
  credentialDescription: z.string(),
  signingSecretDescription: z.string().nullable(),
  configFields: z.array(ConfigFieldDto.omit({ rows: true, fixedUrl: true })),
});
export type IntegrationKindDto = z.infer<typeof IntegrationKindDto>;

export const IntegrationRef = z.object({ integrationId: z.uuid() });

export const IntegrationHistoryQuery = IntegrationRef.extend({
  page: GrantHistoryPage,
});

const connectionFields = {
  name: Field.optional(),
  authMode: IntegrationAuthMode.optional(),
  credentialValue: z.string().trim().min(1).max(32768).nullable().optional(),
  signingSecretValue: z.string().trim().min(1).max(8192).nullable().optional(),
};

export const IntegrationCreateInput = z.strictObject({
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

export const OBJECT_OWNERS_PAGE_SIZE = 25;

export const IntegrationObjectsInput = z.object({
  integrationId: z.uuid(),
  page: z.number().int().min(1).max(1000000).default(1),
  search: z.string().trim().max(200).default(""),
  scopeIds: z.array(ScopeId).max(100).default([]),
});
export type IntegrationObjectsInput = z.infer<typeof IntegrationObjectsInput>;

export const IntegrationObjectDto = z.object({
  objectRef: z.string(),
  owner: z.object({
    id: z.uuid(),
    name: z.string(),
    kind: AgentKind,
    scopeId: ScopeId,
    archived: z.boolean(),
  }),
  skipped: z.boolean(),
  ownedAt: z.date(),
});
export type IntegrationObjectDto = z.infer<typeof IntegrationObjectDto>;

export const IntegrationObjectsPage = z.object({
  objects: z.array(IntegrationObjectDto),
  total: z.number().int(),
});
export type IntegrationObjectsPage = z.infer<typeof IntegrationObjectsPage>;

export const IntegrationObjectRef = z.object({
  integrationId: z.uuid(),
  objectRef: z.string().min(1),
});
export type IntegrationObjectRef = z.infer<typeof IntegrationObjectRef>;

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

export const IntegrationEventAgentInput = z.object({
  integrationId: z.uuid(),
  agentId: z.uuid().nullable(),
});
export type IntegrationEventAgentInput = z.infer<
  typeof IntegrationEventAgentInput
>;

export const IntegrationGrantInput = IntegrationRef.extend({
  recipients: z.array(AgentOrScopeRecipient).min(1).max(200),
  level: GrantLevel,
});
export type IntegrationGrantInput = z.infer<typeof IntegrationGrantInput>;

export const IntegrationRevokeInput = IntegrationRef.extend({
  grantId: z.uuid(),
});
export type IntegrationRevokeInput = z.infer<typeof IntegrationRevokeInput>;

export const IntegrationLevelInput = IntegrationRevokeInput.extend({
  level: GrantLevel,
});
export type IntegrationLevelInput = z.infer<typeof IntegrationLevelInput>;
