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

import type { IntegrationCommandGrant } from "@/definitions/integration.defn";
import type { OAuthParameter } from "@/definitions/oauth.defn";
import type { StoredConfig } from "@/server/integrations/config";

import { agentTable } from "./agent.schema";
import { sessionTable, userTable } from "./auth.schema";
import { scopeTable } from "./scope.schema";

export const integrationTable = snakeCase.table(
  "integration",
  {
    id: uuid().primaryKey(),
    includeDescendants: boolean().notNull().default(true),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "restrict" }),
    agentId: uuid().references(() => agentTable.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    name: text().notNull(),
    authMode: text({
      enum: ["token", "github_app", "oauth_account"],
    }).notNull(),
    credentialCiphertext: text(),
    signingCiphertext: text(),
    signingSecretIgnoredAt: timestamp(),
    signingSecretRecordedAt: timestamp(),
    allowUnknownSenders: boolean().notNull().default(false),
    config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("integration_scope_kind_index")
      .on(table.scopeId, table.kind)
      .where(sql`${table.agentId} is null and ${table.kind} <> 'oauth'`),
    uniqueIndex("integration_agent_kind_index")
      .on(table.agentId, table.kind)
      .where(isNotNull(table.agentId)),
  ],
);

export const integrationCommandGrantTable = snakeCase.table(
  "integration_command_grant",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    includeDescendants: boolean().notNull().default(true),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.integrationId, table.scopeId] })],
);

export const integrationReachChangeTable = snakeCase.table(
  "integration_reach_change",
  {
    id: uuid().primaryKey().defaultRandom(),
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    actorId: text().notNull(),
    actorName: text().notNull(),
    includeDescendants: boolean().notNull(),
    commandGrants: jsonb().$type<IntegrationCommandGrant[]>().notNull(),
    changedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [index().on(table.integrationId, table.changedAt)],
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
    agentId: uuid().references(() => agentTable.id, { onDelete: "cascade" }),
    scopeId: uuid().references(() => scopeTable.id, { onDelete: "cascade" }),
    ownedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.objectRef] }),
    index("integration_object_agent_index").on(table.agentId),
    index("integration_object_scope_index").on(table.scopeId),
    check(
      "integration_object_one_owner",
      sql`(${table.agentId} is null) <> (${table.scopeId} is null)`,
    ),
  ],
);

export const externalIdentityTable = snakeCase.table(
  "external_identity",
  {
    kind: text().notNull(),
    externalUserId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    handle: text(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.externalUserId] }),
    index("external_identity_user_index").on(table.userId),
  ],
);

export const oauthAppTable = snakeCase.table("oauth_app", {
  id: uuid().primaryKey(),
  provider: text({ enum: ["generic", "google"] })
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
    scopeId: uuid().references(() => scopeTable.id, { onDelete: "cascade" }),
    name: text().notNull(),
    includeDescendants: boolean().notNull(),
    accessRevision: text(),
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
