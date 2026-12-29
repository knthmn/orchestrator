import { isNotNull, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { GrantLevel } from "@/definitions/grant.defn";
import type {
  IntegrationEventOutcome,
  IntegrationEventReason,
} from "@/definitions/integrationEvent.defn";
import type { OAuthParameter } from "@/definitions/oauth.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import type { StoredConfig } from "@/server/integrations/config";

import { agentTable } from "./agent.schema";
import { sessionTable, userTable } from "./auth.schema";
import { scopeTable } from "./scope.schema";

export const INTEGRATION_NAME_INDEX = "integration_name_index";

export const integrationTable = snakeCase.table(
  "integration",
  {
    id: uuid().primaryKey(),
    eventAgentId: uuid().references(() => agentTable.id, {
      onDelete: "set null",
    }),
    kind: text().notNull(),
    name: text().notNull(),
    authMode: text({
      enum: ["token", "github_app", "oauth_account"],
    }).notNull(),
    credentialCiphertext: text(),
    connectedAccount: text(),
    postingAccountId: text(),
    signingCiphertext: text(),
    signingSecretIgnoredAt: timestamp(),
    signingSecretRecordedAt: timestamp(),
    allowUnknownSenders: boolean().notNull().default(false),
    config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex(INTEGRATION_NAME_INDEX).on(sql`lower(${table.name})`),
  ],
);

export const integrationGrantTable = snakeCase.table(
  "integration_grant",
  {
    id: uuid().primaryKey().defaultRandom(),
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    agentId: uuid().references(() => agentTable.id, { onDelete: "cascade" }),
    scopeId: uuid().references(() => scopeTable.id, { onDelete: "cascade" }),
    level: text().$type<GrantLevel>().notNull(),
    grantedBy: jsonb().$type<ScopeActor>(),
    grantedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("integration_grant_agent_index")
      .on(table.integrationId, table.agentId)
      .where(isNotNull(table.agentId)),
    uniqueIndex("integration_grant_scope_index")
      .on(table.integrationId, table.scopeId)
      .where(isNotNull(table.scopeId)),
    index("integration_grant_agent_id_index").on(table.agentId),
    index("integration_grant_scope_id_index").on(table.scopeId),
    check(
      "integration_grant_recipient_check",
      sql`(${table.agentId} is null) <> (${table.scopeId} is null)`,
    ),
    check(
      "integration_grant_level_check",
      sql`${table.level} in ('native', 'command')`,
    ),
  ],
);

export const integrationConfigChangeTable = snakeCase.table(
  "integration_config_change",
  {
    id: uuid().primaryKey().defaultRandom(),
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    actor: jsonb()
      .$type<{ type: "agent" | "person"; id: string; name: string }>()
      .notNull(),
    field: text().notNull(),
    label: text().notNull(),
    columns: jsonb().$type<string[]>().notNull(),
    before: jsonb().$type<StoredConfig[string]>().notNull(),
    after: jsonb().$type<StoredConfig[string]>().notNull(),
    changedAt: timestamp()
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index("integration_config_change_history_index").on(
      table.integrationId,
      table.changedAt,
      table.id,
    ),
  ],
);

export const integrationObjectTable = snakeCase.table(
  "integration_object",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    objectRef: text().notNull(),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
    ownedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.objectRef] }),
    index("integration_object_agent_index").on(table.agentId),
  ],
);

export const inboundCommentTable = snakeCase.table("inbound_comment", {
  key: text().primaryKey(),
});

export const externalIdentityTable = snakeCase.table(
  "external_identity",
  {
    kind: text().notNull(),
    externalUserId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    handle: text(),
    source: text({ enum: ["manual", "email", "signin"] })
      .notNull()
      .default("manual"),
    email: text(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.externalUserId] }),
    index("external_identity_user_index").on(table.userId),
  ],
);

export const externalIdentityMissTable = snakeCase.table(
  "external_identity_miss",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    externalUserId: text().notNull(),
    reason: text({ enum: ["no email", "no match"] }).notNull(),
    checkedAt: timestamp().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.externalUserId] }),
  ],
);

export const oauthAppTable = snakeCase.table("oauth_app", {
  id: uuid().primaryKey(),
  provider: text({ enum: ["generic", "google", "github", "gitlab"] })
    .notNull()
    .default("generic"),
  name: text().notNull(),
  issuerUrl: text(),
  clientId: text().notNull(),
  clientSecretCiphertext: text(),
  authorizationEndpoint: text().notNull(),
  tokenEndpoint: text().notNull(),
  revocationEndpoint: text(),
  userinfoEndpoint: text(),
  scopes: text().notNull(),
  resourceOrigins: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  clientAuth: text({ enum: ["header", "body", "none"] }).notNull(),
  pkce: boolean().notNull(),
  extraParameters: jsonb().$type<OAuthParameter[]>().notNull(),
  identity: text({ enum: ["id_token", "userinfo", "none"] }).notNull(),
  identityIdField: text().notNull(),
  identityLabelField: text().notNull(),
  tokensExpire: boolean().notNull(),
  credentialsRejectedAt: timestamp(),
  pushTopic: text(),
  pushServiceAccount: text(),
  pushToken: text().unique(),
  lastPushAt: timestamp(),
  pushRejectedAt: timestamp(),
  pushRejectReason: text(),
  pushRejectWindowAt: timestamp(),
  pushRejectCount: integer().notNull().default(0),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});

export const oauthAccountTable = snakeCase.table(
  "oauth_account",
  {
    integrationId: uuid()
      .primaryKey()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => oauthAppTable.id, { onDelete: "restrict" }),
    ownerId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "restrict" }),
    accountId: text(),
    accountLabel: text().notNull(),
    grantedScopes: jsonb().$type<string[]>().notNull(),
    accessTokenCiphertext: text().notNull(),
    accessTokenExpiresAt: timestamp(),
    refreshTokenCiphertext: text(),
    generation: integer().notNull(),
    reconnectRequiredAt: timestamp(),
    refreshedAt: timestamp(),
    linkedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("oauth_account_app_account_index")
      .on(table.appId, table.accountId)
      .where(isNotNull(table.accountId)),
    index("oauth_account_owner_index").on(table.ownerId),
  ],
);

export const oauthLinkStateTable = snakeCase.table(
  "oauth_link_state",
  {
    stateHash: text().primaryKey(),
    sessionId: text()
      .notNull()
      .references(() => sessionTable.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => oauthAppTable.id, { onDelete: "cascade" }),
    integrationId: uuid().references(() => integrationTable.id, {
      onDelete: "cascade",
    }),
    name: text().notNull(),
    identityKind: text(),
    verifierCiphertext: text().notNull(),
    nonce: text().notNull(),
    expiresAt: timestamp().notNull(),
  },
  (table) => [index("oauth_link_state_expires_index").on(table.expiresAt)],
);

export const gmailWatchTable = snakeCase.table("gmail_watch", {
  integrationId: uuid()
    .primaryKey()
    .references(() => integrationTable.id, { onDelete: "cascade" }),
  historyId: text(),
  expiresAt: timestamp(),
  enabledAt: timestamp().notNull(),
  lastNotificationAt: timestamp(),
  pausedAt: timestamp(),
  lastSyncAt: timestamp(),
  error: text(),
  errorAt: timestamp(),
  watchFailed: boolean().notNull().default(false),
  gapFrom: timestamp(),
  gapTo: timestamp(),
  eventsRecordedSince: timestamp().notNull().defaultNow(),
});

export const gmailDeliveredTable = snakeCase.table(
  "gmail_delivered",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    messageId: text().notNull(),
    deliveredAt: timestamp().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.messageId] }),
    index("gmail_delivered_time_index").on(table.deliveredAt),
  ],
);

export const gmailEventTable = snakeCase.table(
  "gmail_event",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    messageId: text().notNull(),
    receivedAt: timestamp().notNull(),
    senderAddress: text(),
    senderName: text(),
    senderVerified: boolean().notNull().default(false),
    outcome: text().$type<IntegrationEventOutcome>().notNull(),
    reason: text().$type<IntegrationEventReason>(),
    error: text(),
    agentId: uuid(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.messageId] }),
    index("gmail_event_time_index").on(table.receivedAt),
  ],
);
