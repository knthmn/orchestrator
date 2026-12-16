import * as z from "zod";

import { ScopeId } from "@/definitions/scope.defn";

export const OAUTH_PARAMETERS_MAX = 10;
const OAUTH_URL_MAX_LENGTH = 2000;

const HttpsUrl = z
  .url({ protocol: /^https$/ })
  .max(OAUTH_URL_MAX_LENGTH)
  .refine((value) => !URL.canParse(value) || !new URL(value).hash, {
    message: "Remove the fragment from the URL.",
  });

const OptionalUrl = z.union([HttpsUrl, z.literal("").transform(() => null)]);

const Text = z.string().trim().max(200);

export const OAuthClientAuth = z.enum(["header", "body", "none"]);
export type OAuthClientAuth = z.infer<typeof OAuthClientAuth>;

export const OAuthProvider = z.enum(["generic", "google"]);
export type OAuthProvider = z.infer<typeof OAuthProvider>;

export const OAuthIdentity = z.enum(["id_token", "userinfo", "none"]);
export type OAuthIdentity = z.infer<typeof OAuthIdentity>;

export const OAuthParameter = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9_.-]+$/),
  value: z.string().trim().max(500),
});
export type OAuthParameter = z.infer<typeof OAuthParameter>;

export const OAuthEndpoints = z.object({
  authorizationEndpoint: HttpsUrl.nullable(),
  tokenEndpoint: HttpsUrl.nullable(),
  revocationEndpoint: HttpsUrl.nullable(),
  userinfoEndpoint: HttpsUrl.nullable(),
});
export type OAuthEndpoints = z.infer<typeof OAuthEndpoints>;

const appFields = {
  name: Text.min(1),
  issuerUrl: OptionalUrl.optional(),
  clientId: Text.min(1),
  scopes: z.string().trim().max(2000),
  authorizationEndpoint: OptionalUrl.optional(),
  tokenEndpoint: OptionalUrl.optional(),
  revocationEndpoint: OptionalUrl.optional(),
  userinfoEndpoint: OptionalUrl.optional(),
  clientAuth: OAuthClientAuth,
  pkce: z.boolean(),
  extraParameters: z.array(OAuthParameter).max(OAUTH_PARAMETERS_MAX),
  identity: OAuthIdentity,
  identityIdField: Text,
  identityLabelField: Text,
  tokensExpire: z.boolean(),
};

export const GMAIL_PUSH_PUBLISHER = "gmail-api-push@system.gserviceaccount.com";
export const PUSH_TOPIC_PATTERN =
  /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}$/;
export const PUSH_SERVICE_ACCOUNT_PATTERN =
  /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;

const PushTopic = z.string().trim().max(255).regex(PUSH_TOPIC_PATTERN);
const PushServiceAccount = z
  .string()
  .trim()
  .max(254)
  .regex(PUSH_SERVICE_ACCOUNT_PATTERN);

const pushFields = {
  pushTopic: PushTopic.nullable().optional(),
  pushServiceAccount: PushServiceAccount.nullable().optional(),
};

export const OAuthAppCreateInput = z.strictObject({
  provider: OAuthProvider.optional(),
  ...appFields,
  ...pushFields,
  clientSecret: z.string().trim().min(1).max(8192).optional(),
});
export type OAuthAppCreateInput = z.infer<typeof OAuthAppCreateInput>;

export const OAuthAppUpdateInput = z.strictObject({
  appId: z.uuid(),
  ...appFields,
  ...pushFields,
  clientSecret: z.string().trim().min(1).max(8192).nullable().optional(),
});
export type OAuthAppUpdateInput = z.infer<typeof OAuthAppUpdateInput>;

export const OAuthAppRef = z.object({ appId: z.uuid() });

export const OAuthDiscoverInput = z.object({ issuerUrl: HttpsUrl });

export const OAuthAppDto = z.object({
  id: z.uuid(),
  provider: OAuthProvider,
  name: z.string(),
  issuerUrl: z.string().nullable(),
  clientId: z.string(),
  clientSecretSet: z.boolean(),
  authorizationEndpoint: z.string(),
  tokenEndpoint: z.string(),
  revocationEndpoint: z.string().nullable(),
  userinfoEndpoint: z.string().nullable(),
  scopes: z.string(),
  clientAuth: OAuthClientAuth,
  pkce: z.boolean(),
  extraParameters: z.array(OAuthParameter),
  identity: OAuthIdentity,
  identityIdField: z.string(),
  identityLabelField: z.string(),
  tokensExpire: z.boolean(),
  credentialsRejectedAt: z.date().nullable(),
  push: z
    .object({
      topic: z.string().nullable(),
      serviceAccount: z.string().nullable(),
      endpoint: z.string(),
      lastPushAt: z.date().nullable(),
      rejectedAt: z.date().nullable(),
      rejectReason: z.string().nullable(),
      rejectedLastHour: z.number(),
    })
    .nullable(),
  connections: z.array(z.object({ id: z.uuid(), name: z.string() })),
  createdAt: z.date(),
});
export type OAuthAppDto = z.infer<typeof OAuthAppDto>;

export const OAuthAppsDto = z.object({
  apps: z.array(OAuthAppDto),
  redirectUri: z.string(),
});
export type OAuthAppsDto = z.infer<typeof OAuthAppsDto>;

export const OAuthLinkInput = z.union([
  z.strictObject({
    appId: z.uuid(),
    scopeId: ScopeId,
    name: Text.optional(),
    includeDescendants: z.boolean(),
    expectedAccessRevision: z.string().length(64),
  }),
  z.strictObject({ integrationId: z.uuid() }),
]);
export type OAuthLinkInput = z.infer<typeof OAuthLinkInput>;

export const OAuthMoveInput = z.strictObject({
  integrationId: z.uuid(),
  scopeId: ScopeId,
  includeDescendants: z.boolean(),
  expectedAccessRevision: z.string().length(64),
});
export type OAuthMoveInput = z.infer<typeof OAuthMoveInput>;

export const OAuthInboundInput = z.strictObject({
  integrationId: z.uuid(),
  action: z.enum(["enable", "disable", "retry"]),
});
export type OAuthInboundInput = z.infer<typeof OAuthInboundInput>;

export const OAuthCompleteInput = z.object({
  state: z.string().min(1).max(200),
  code: z.string().min(1).max(4096).optional(),
  error: z.string().max(200).optional(),
});
export type OAuthCompleteInput = z.infer<typeof OAuthCompleteInput>;

export const OAuthLinkProblem = z.object({ message: z.string() });

export const OAuthAppField = z.enum([
  "issuerUrl",
  "clientSecret",
  "scopes",
  "authorizationEndpoint",
  "tokenEndpoint",
  "userinfoEndpoint",
  "pkce",
  "identityIdField",
  "pushTopic",
  "pushServiceAccount",
]);
export type OAuthAppField = z.infer<typeof OAuthAppField>;

export const OAuthAppProblem = z.object({
  message: z.string(),
  field: OAuthAppField.optional(),
});
export type OAuthAppProblem = z.infer<typeof OAuthAppProblem>;

export const OAuthAccountDto = z.object({
  appId: z.uuid(),
  appName: z.string(),
  provider: OAuthProvider,
  requestedScopes: z.array(z.string()),
  accountLabel: z.string(),
  verified: z.boolean(),
  revokes: z.boolean(),
  owner: z.object({ id: z.string(), name: z.string() }),
  grantedScopes: z.array(z.string()),
  missingScopes: z.array(z.string()),
  linkedAt: z.date(),
  refreshedAt: z.date().nullable(),
  reconnectRequiredAt: z.date().nullable(),
  inbound: z
    .object({
      enabledAt: z.date(),
      watching: z.boolean(),
      lastNotificationAt: z.date().nullable(),
      stale: z.boolean(),
      error: z.string().nullable(),
      errorAt: z.date().nullable(),
      gap: z.object({ from: z.date(), to: z.date() }).nullable(),
    })
    .nullable(),
  pushReady: z.boolean(),
});
export type OAuthAccountDto = z.infer<typeof OAuthAccountDto>;

export type GmailInboundDto = NonNullable<OAuthAccountDto["inbound"]>;
