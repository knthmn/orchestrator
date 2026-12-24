import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  GOOGLE_IDENTITY_SCOPES,
  GOOGLE_ISSUER,
  GOOGLE_RESOURCE_ORIGINS,
  grantedGoogleScopes,
} from "@/definitions/google/google";
import type {
  OAuthAccountDto,
  OAuthAppCreateInput,
  OAuthAppDto,
  OAuthAppField,
  OAuthAppProblem,
  OAuthAppUpdateInput,
  OAuthCompleteInput,
  OAuthEndpoints,
  OAuthProvider,
} from "@/definitions/oauth.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { userTable } from "@/server/database/auth.schema";
import { violatedConstraint } from "@/server/database/database";
import {
  externalIdentityTable,
  gmailWatchTable,
  INTEGRATION_NAME_INDEX,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
  oauthLinkStateTable,
} from "@/server/database/integration.schema";
import { OAUTH_KIND } from "@/server/integrations/oauthKind";
import {
  authorizationUrl,
  discover,
  hashToken,
  idTokenIdentity,
  type OAuthClient,
  type OAuthFetch,
  pkceChallenge,
  randomToken,
  requestTokens,
  revokeToken,
  splitScopes,
  type TokenSet,
  userinfoIdentity,
} from "@/server/integrations/oauthProtocol";
import { gmailPushUrl } from "@/server/services/GmailInboundService";
import { removeIntegrationGrants } from "@/server/services/grants";
import { publicFetch } from "@/server/triggers/hosts";

type Deps = Pick<
  Cradle,
  | "database"
  | "secretCipher"
  | "secrets"
  | "scopes"
  | "integrations"
  | "logger"
  | "gmailInbound"
>;

type AppRow = typeof oauthAppTable.$inferSelect;
type AccountRow = typeof oauthAccountTable.$inferSelect;

export type OAuthAppError =
  | { type: "OAUTH_APP_NOT_FOUND" }
  | { type: "OAUTH_APP_INVALID"; data: OAuthAppProblem };

export type OAuthLinkError =
  | OAuthAppError
  | { type: "INTEGRATION_NOT_FOUND" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "INTEGRATION_CHANGED" }
  | { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } }
  | { type: "NAME_TAKEN" }
  | { type: "CONFIG_INVALID"; data: { message: string } };

export type OAuthCompleteError = {
  type: "LINK_FAILED";
  data: {
    reason: LinkFailure;
    message: string;
    integrationId: string | null;
    identityKind?: string;
  };
};

export type OAuthIdentityLinkError = { type: "NO_SIGN_IN_APP" };

const IDENTITY_PRESETS = {
  github: {
    issuerUrl: undefined,
    scopes: "",
    authorizationEndpoint: "https://github.com/login/oauth/authorize",
    tokenEndpoint: "https://github.com/login/oauth/access_token",
    revocationEndpoint: undefined,
    userinfoEndpoint: "https://api.github.com/user",
    clientAuth: "body",
    pkce: true,
    extraParameters: [],
    identity: "userinfo",
    identityIdField: "id",
    identityLabelField: "login",
    tokensExpire: false,
  },
  gitlab: {
    issuerUrl: "https://gitlab.com",
    scopes: "openid",
    authorizationEndpoint: "https://gitlab.com/oauth/authorize",
    tokenEndpoint: "https://gitlab.com/oauth/token",
    revocationEndpoint: "https://gitlab.com/oauth/revoke",
    userinfoEndpoint: "https://gitlab.com/oauth/userinfo",
    clientAuth: "body",
    pkce: true,
    extraParameters: [],
    identity: "id_token",
    identityIdField: "sub",
    identityLabelField: "nickname",
    tokensExpire: false,
  },
} as const;

type LinkFailure =
  | "state"
  | "denied"
  | "exchange"
  | "no_refresh_token"
  | "identity"
  | "different_account"
  | "already_linked"
  | "access_changed";

export type OAuthAccessToken = { token: string; expiresAt: Date | null };

const STATE_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 6 * 60_000;
const DEFAULT_LIFETIME_S = 3600;
const RECONNECT_CODES = new Set(["invalid_grant", "unauthorized_client"]);

export function oauthRedirectUri(origin: string): string {
  return new URL("/oauth/callback", origin).href;
}

function incompletePush(
  topic: string | null,
  serviceAccount: string | null,
): OAuthAppError | undefined {
  if ((topic === null) === (serviceAccount === null)) return undefined;
  return {
    type: "OAUTH_APP_INVALID",
    data:
      topic === null
        ? {
            message: "Enter the topic, or clear the push service account.",
            field: "pushTopic",
          }
        : {
            message: "Enter the push service account, or clear the topic.",
            field: "pushServiceAccount",
          },
  };
}

export class OAuthService {
  fetch: OAuthFetch | undefined = undefined;
  readonly #refreshing = new Map<
    string,
    Promise<Result<OAuthAccessToken, string>>
  >();
  readonly #redacted = new Map<string, string>();
  googleIssuer = GOOGLE_ISSUER;

  constructor(private readonly deps: Deps) {}

  get #fetch(): OAuthFetch {
    return this.fetch ?? this.deps.integrations.fetch ?? publicFetch;
  }

  #seal(value: string, context: string): string {
    return this.deps.secretCipher.encrypt(value, context);
  }

  #open(value: string, context: string): string {
    return this.deps.secretCipher.decrypt(value, context);
  }

  #client(app: AppRow): OAuthClient {
    return {
      clientId: app.clientId,
      clientAuth: app.clientAuth,
      clientSecret:
        app.clientSecretCiphertext === null
          ? null
          : this.#open(app.clientSecretCiphertext, `${app.id}:client-secret`),
    };
  }

  async discover(issuerUrl: string): Promise<Result<OAuthEndpoints, string>> {
    return discover(this.#fetch, issuerUrl);
  }

  async listApps(origin: string): Promise<OAuthAppDto[]> {
    const apps = await this.deps.database
      .select()
      .from(oauthAppTable)
      .orderBy(asc(oauthAppTable.name), asc(oauthAppTable.id));
    const connections = await this.deps.database
      .select({
        appId: oauthAccountTable.appId,
        id: integrationTable.id,
        name: integrationTable.name,
      })
      .from(oauthAccountTable)
      .innerJoin(
        integrationTable,
        eq(integrationTable.id, oauthAccountTable.integrationId),
      )
      .orderBy(asc(integrationTable.name));
    return apps.map((app) => ({
      id: app.id,
      provider: app.provider,
      name: app.name,
      issuerUrl: app.issuerUrl,
      clientId: app.clientId,
      clientSecretSet: app.clientSecretCiphertext !== null,
      authorizationEndpoint: app.authorizationEndpoint,
      tokenEndpoint: app.tokenEndpoint,
      revocationEndpoint: app.revocationEndpoint,
      userinfoEndpoint: app.userinfoEndpoint,
      scopes: app.scopes,
      resourceOrigins: appResourceOrigins(app),
      clientAuth: app.clientAuth,
      pkce: app.pkce,
      extraParameters: app.extraParameters,
      identity: app.identity,
      identityIdField: app.identityIdField,
      identityLabelField: app.identityLabelField,
      tokensExpire: app.tokensExpire,
      credentialsRejectedAt: app.credentialsRejectedAt,
      push:
        app.provider !== "google" || app.pushToken === null
          ? null
          : {
              topic: app.pushTopic,
              serviceAccount: app.pushServiceAccount,
              endpoint: gmailPushUrl(origin, app.pushToken),
              lastPushAt: app.lastPushAt,
              rejectedAt: app.pushRejectedAt,
              rejectReason: app.pushRejectReason,
              rejectedLastHour:
                app.pushRejectWindowAt !== null &&
                Date.now() - app.pushRejectWindowAt.getTime() < 60 * 60_000
                  ? app.pushRejectCount
                  : 0,
            },
      connections: connections
        .filter((row) => row.appId === app.id)
        .map(({ id, name }) => ({ id, name })),
      createdAt: app.createdAt,
    }));
  }

  #granted(provider: OAuthProvider, scope: string[]): string[];
  #granted(provider: OAuthProvider, scope: string[] | null): string[] | null;
  #granted(provider: OAuthProvider, scope: string[] | null) {
    return scope !== null && provider === "google"
      ? grantedGoogleScopes(scope)
      : scope;
  }

  #preset<T extends OAuthAppCreateInput | OAuthAppUpdateInput>(
    provider: OAuthProvider,
    input: T,
  ): T {
    if (provider === "github" || provider === "gitlab")
      return {
        ...input,
        ...IDENTITY_PRESETS[provider],
        extraParameters: [],
      };
    if (provider !== "google") return input;
    return {
      ...input,
      issuerUrl: this.googleIssuer,
      scopes: [
        ...new Set([...GOOGLE_IDENTITY_SCOPES, ...splitScopes(input.scopes)]),
      ].join(" "),
      authorizationEndpoint: undefined,
      tokenEndpoint: undefined,
      revocationEndpoint: undefined,
      userinfoEndpoint: undefined,
      clientAuth: "header",
      pkce: true,
      extraParameters: [
        { name: "access_type", value: "offline" },
        { name: "prompt", value: "consent" },
        { name: "include_granted_scopes", value: "true" },
      ],
      identity: "id_token",
      identityIdField: "sub",
      identityLabelField: "email",
      tokensExpire: true,
    };
  }

  async #appFields(
    input: OAuthAppCreateInput | OAuthAppUpdateInput,
    existing: AppRow | undefined,
  ): Promise<
    Result<
      Omit<
        AppRow,
        | "id"
        | "createdAt"
        | "updatedAt"
        | "clientSecretCiphertext"
        | "credentialsRejectedAt"
        | "provider"
        | "pushTopic"
        | "pushServiceAccount"
        | "pushToken"
        | "lastPushAt"
        | "pushRejectedAt"
        | "pushRejectReason"
        | "pushRejectWindowAt"
        | "pushRejectCount"
      >,
      OAuthAppError
    >
  > {
    const invalid = (message: string, field?: OAuthAppField) =>
      err({
        type: "OAUTH_APP_INVALID" as const,
        data: field === undefined ? { message } : { message, field },
      });
    const issuerUrl = input.issuerUrl ?? null;
    const issuerChanged = issuerUrl !== (existing?.issuerUrl ?? null);
    const kept = (key: keyof OAuthEndpoints) => {
      const value = input[key];
      if (value !== undefined) return value;
      return issuerChanged || existing === undefined ? null : existing[key];
    };
    let endpoints: OAuthEndpoints = {
      authorizationEndpoint: kept("authorizationEndpoint"),
      tokenEndpoint: kept("tokenEndpoint"),
      revocationEndpoint: kept("revocationEndpoint"),
      userinfoEndpoint: kept("userinfoEndpoint"),
    };
    if (
      issuerUrl !== null &&
      (issuerChanged ||
        endpoints.authorizationEndpoint === null ||
        endpoints.tokenEndpoint === null)
    ) {
      const found = await this.discover(issuerUrl);
      if (found.isOk())
        endpoints = {
          authorizationEndpoint:
            (issuerChanged ? null : endpoints.authorizationEndpoint) ??
            found.value.authorizationEndpoint,
          tokenEndpoint:
            (issuerChanged ? null : endpoints.tokenEndpoint) ??
            found.value.tokenEndpoint,
          revocationEndpoint:
            (issuerChanged ? null : endpoints.revocationEndpoint) ??
            found.value.revocationEndpoint,
          userinfoEndpoint:
            (issuerChanged ? null : endpoints.userinfoEndpoint) ??
            found.value.userinfoEndpoint,
        };
      else if (
        endpoints.authorizationEndpoint === null ||
        endpoints.tokenEndpoint === null
      )
        return invalid(found.error, "issuerUrl");
    }
    if (
      endpoints.authorizationEndpoint === null ||
      endpoints.tokenEndpoint === null
    )
      return invalid(
        "Enter an issuer URL, or the authorization and token endpoints under Advanced.",
        endpoints.authorizationEndpoint === null
          ? "authorizationEndpoint"
          : "tokenEndpoint",
      );
    if (input.identity === "userinfo" && endpoints.userinfoEndpoint === null)
      return invalid(
        "Enter the userinfo endpoint for the account lookup.",
        "userinfoEndpoint",
      );
    if (
      input.identity === "id_token" &&
      !splitScopes(input.scopes).includes("openid")
    )
      return invalid("Add the openid scope to read the ID token.", "scopes");
    if (
      input.identity !== "none" &&
      (input.identityIdField === "" || input.identityLabelField === "")
    )
      return invalid(
        "Enter the account ID and label fields.",
        "identityIdField",
      );
    if (input.clientAuth === "none" && !input.pkce)
      return invalid("A client without a secret must use PKCE.", "pkce");
    const resourceOrigins =
      input.resourceOrigins === undefined
        ? ok(existing?.resourceOrigins ?? [])
        : parseResourceOrigins(input.resourceOrigins);
    if (resourceOrigins.isErr())
      return invalid(resourceOrigins.error, "resourceOrigins");
    return ok({
      name: input.name,
      issuerUrl,
      clientId: input.clientId,
      authorizationEndpoint: endpoints.authorizationEndpoint,
      tokenEndpoint: endpoints.tokenEndpoint,
      revocationEndpoint: endpoints.revocationEndpoint,
      userinfoEndpoint: endpoints.userinfoEndpoint,
      scopes: splitScopes(input.scopes).join(" "),
      resourceOrigins: resourceOrigins.value,
      clientAuth: input.clientAuth,
      pkce: input.pkce,
      extraParameters: input.extraParameters,
      identity: input.identity,
      identityIdField: input.identity === "none" ? "" : input.identityIdField,
      identityLabelField:
        input.identity === "none" ? "" : input.identityLabelField,
      tokensExpire: input.tokensExpire,
    });
  }

  async createApp(
    request: OAuthAppCreateInput,
  ): Promise<Result<{ appId: string }, OAuthAppError>> {
    const provider = request.provider ?? "generic";
    const input = this.#preset(provider, request);
    const fields = await this.#appFields(input, undefined);
    if (fields.isErr()) return err(fields.error);
    const pushProblem = incompletePush(
      request.pushTopic ?? null,
      request.pushServiceAccount ?? null,
    );
    if (pushProblem !== undefined) return err(pushProblem);
    if (input.clientAuth !== "none" && input.clientSecret === undefined)
      return err({
        type: "OAUTH_APP_INVALID",
        data: { message: "Enter the client secret.", field: "clientSecret" },
      });
    const id = randomUUID();
    await this.deps.database.insert(oauthAppTable).values({
      id,
      provider,
      ...fields.value,
      ...(provider === "google"
        ? {
            pushTopic: request.pushTopic ?? null,
            pushServiceAccount: request.pushServiceAccount ?? null,
            pushToken: randomToken(),
          }
        : {}),
      clientSecretCiphertext:
        input.clientSecret === undefined || input.clientAuth === "none"
          ? null
          : this.#seal(input.clientSecret, `${id}:client-secret`),
    });
    return ok({ appId: id });
  }

  async updateApp(
    request: OAuthAppUpdateInput,
  ): Promise<Result<{ reconnectRequired: number }, OAuthAppError>> {
    const existing = await this.#app(request.appId);
    if (existing.isErr()) return err(existing.error);
    const app = existing.value;
    const input = this.#preset(app.provider, request);
    const fields = await this.#appFields(input, app);
    if (fields.isErr()) return err(fields.error);
    const pushProblem = incompletePush(
      request.pushTopic === undefined ? app.pushTopic : request.pushTopic,
      request.pushServiceAccount === undefined
        ? app.pushServiceAccount
        : request.pushServiceAccount,
    );
    if (pushProblem !== undefined) return err(pushProblem);
    const next = fields.value;
    const origin = (url: string | null) =>
      url === null ? null : new URL(url).origin;
    const secretMoves =
      origin(next.tokenEndpoint) !== origin(app.tokenEndpoint) ||
      (next.revocationEndpoint !== null &&
        origin(next.revocationEndpoint) !== origin(app.revocationEndpoint));
    const secretCiphertext =
      input.clientAuth === "none" || input.clientSecret === null
        ? null
        : input.clientSecret === undefined
          ? secretMoves
            ? null
            : app.clientSecretCiphertext
          : this.#seal(input.clientSecret, `${app.id}:client-secret`);
    if (input.clientAuth !== "none" && secretCiphertext === null)
      return err({
        type: "OAUTH_APP_INVALID",
        data: {
          message:
            secretMoves && app.clientSecretCiphertext !== null
              ? "Enter the client secret again to send it to a new token or revocation endpoint."
              : "Enter the client secret.",
          field: "clientSecret",
        },
      });
    const breaking =
      next.clientId !== app.clientId ||
      origin(next.revocationEndpoint) !== origin(app.revocationEndpoint) ||
      (next.identity === "id_token" && next.issuerUrl !== app.issuerUrl) ||
      next.authorizationEndpoint !== app.authorizationEndpoint ||
      next.tokenEndpoint !== app.tokenEndpoint ||
      (next.identity === "userinfo" &&
        next.userinfoEndpoint !== app.userinfoEndpoint) ||
      next.identity !== app.identity ||
      next.identityIdField !== app.identityIdField;
    const push =
      app.provider === "google"
        ? {
            ...(request.pushTopic === undefined
              ? {}
              : { pushTopic: request.pushTopic }),
            ...(request.pushServiceAccount === undefined
              ? {}
              : { pushServiceAccount: request.pushServiceAccount }),
            ...(app.pushToken === null ? { pushToken: randomToken() } : {}),
          }
        : {};
    const topicChanged =
      push.pushTopic !== undefined && push.pushTopic !== app.pushTopic;
    const now = new Date();
    const reconnect = await this.deps.database.transaction(async (tx) => {
      await tx
        .update(oauthAppTable)
        .set({
          ...next,
          ...push,
          clientSecretCiphertext: secretCiphertext,
          ...(secretCiphertext !== app.clientSecretCiphertext ||
          next.clientId !== app.clientId ||
          next.clientAuth !== app.clientAuth
            ? { credentialsRejectedAt: null }
            : {}),
          updatedAt: now,
        })
        .where(eq(oauthAppTable.id, app.id));
      if (!breaking) return [];
      const rows = await tx
        .update(oauthAccountTable)
        .set({
          reconnectRequiredAt: sql`coalesce(${oauthAccountTable.reconnectRequiredAt}, ${now})`,
          generation: sql`${oauthAccountTable.generation} + 1`,
        })
        .where(eq(oauthAccountTable.appId, app.id))
        .returning({ id: oauthAccountTable.integrationId });
      if (rows.length > 0)
        await tx
          .update(gmailWatchTable)
          .set({
            expiresAt: null,
            pausedAt: sql`coalesce(${gmailWatchTable.pausedAt}, ${now})`,
          })
          .where(
            inArray(
              gmailWatchTable.integrationId,
              rows.map((row) => row.id),
            ),
          );
      return rows;
    });
    if (topicChanged && !breaking) {
      const watched = await this.deps.database
        .select({ id: gmailWatchTable.integrationId })
        .from(gmailWatchTable)
        .innerJoin(
          oauthAccountTable,
          eq(oauthAccountTable.integrationId, gmailWatchTable.integrationId),
        )
        .where(eq(oauthAccountTable.appId, app.id));
      for (const { id } of watched) await this.deps.gmailInbound.rewatch(id);
    }
    return ok({ reconnectRequired: reconnect.length });
  }

  async deleteApp(
    appId: string,
    actor: ScopeActor,
  ): Promise<Result<void, OAuthAppError>> {
    const existing = await this.#app(appId);
    if (existing.isErr()) return err(existing.error);
    const app = existing.value;
    const watched = await this.deps.database
      .select({ id: gmailWatchTable.integrationId })
      .from(gmailWatchTable)
      .innerJoin(
        oauthAccountTable,
        eq(oauthAccountTable.integrationId, gmailWatchTable.integrationId),
      )
      .where(eq(oauthAccountTable.appId, appId));
    for (const { id } of watched) await this.deps.gmailInbound.stopWatch(id);
    const affected = await this.deps.integrations.grantedAgents(
      (
        await this.deps.database
          .select({ id: oauthAccountTable.integrationId })
          .from(oauthAccountTable)
          .where(eq(oauthAccountTable.appId, appId))
      ).map((row) => row.id),
    );
    const removed = await this.deps.database.transaction(async (tx) => {
      await tx
        .select({ id: oauthAppTable.id })
        .from(oauthAppTable)
        .where(eq(oauthAppTable.id, appId))
        .for("update");
      const rows = await tx
        .select({ account: oauthAccountTable, name: integrationTable.name })
        .from(oauthAccountTable)
        .innerJoin(
          integrationTable,
          eq(integrationTable.id, oauthAccountTable.integrationId),
        )
        .where(eq(oauthAccountTable.appId, appId));
      for (const row of rows)
        await removeIntegrationGrants(
          tx,
          { id: row.account.integrationId, name: row.name },
          actor,
        );
      const ids = rows.map((row) => row.account.integrationId);
      if (ids.length > 0)
        await tx
          .delete(integrationTable)
          .where(inArray(integrationTable.id, ids));
      await tx.delete(oauthAppTable).where(eq(oauthAppTable.id, appId));
      return rows;
    });
    await this.deps.integrations.applySettings(affected);
    await Promise.all(
      removed.map(async ({ account }) => {
        this.#forget(account.integrationId);
        if (account.reconnectRequiredAt === null)
          await this.#revoke(app, this.#storedTokens(account));
        this.deps.logger.info(
          { integrationId: account.integrationId },
          "Unlinked OAuth account",
        );
      }),
    );
    return ok(undefined);
  }

  async #app(id: string): Promise<Result<AppRow, OAuthAppError>> {
    const [row] = await this.deps.database
      .select()
      .from(oauthAppTable)
      .where(eq(oauthAppTable.id, id));
    return row === undefined ? err({ type: "OAUTH_APP_NOT_FOUND" }) : ok(row);
  }

  async #account(integrationId: string) {
    const [row] = await this.deps.database
      .select({
        account: oauthAccountTable,
        integration: integrationTable,
        ownerName: userTable.name,
      })
      .from(oauthAccountTable)
      .innerJoin(
        integrationTable,
        eq(integrationTable.id, oauthAccountTable.integrationId),
      )
      .innerJoin(userTable, eq(userTable.id, oauthAccountTable.ownerId))
      .where(eq(oauthAccountTable.integrationId, integrationId));
    return row;
  }

  async resourceOrigins(integrationId: string): Promise<string[]> {
    const [row] = await this.deps.database
      .select({
        provider: oauthAppTable.provider,
        resourceOrigins: oauthAppTable.resourceOrigins,
      })
      .from(oauthAccountTable)
      .innerJoin(oauthAppTable, eq(oauthAppTable.id, oauthAccountTable.appId))
      .where(eq(oauthAccountTable.integrationId, integrationId));
    return row === undefined ? [] : appResourceOrigins(row);
  }

  async accounts(ids?: string[]): Promise<Map<string, OAuthAccountDto>> {
    if (ids?.length === 0) return new Map();
    const rows = await this.deps.database
      .select({
        account: oauthAccountTable,
        appName: oauthAppTable.name,
        appScopes: oauthAppTable.scopes,
        provider: oauthAppTable.provider,
        revocationEndpoint: oauthAppTable.revocationEndpoint,
        pushTopic: oauthAppTable.pushTopic,
        pushServiceAccount: oauthAppTable.pushServiceAccount,
        ownerName: userTable.name,
        ownerEmail: userTable.email,
      })
      .from(oauthAccountTable)
      .innerJoin(oauthAppTable, eq(oauthAppTable.id, oauthAccountTable.appId))
      .innerJoin(userTable, eq(userTable.id, oauthAccountTable.ownerId))
      .where(
        ids === undefined
          ? undefined
          : inArray(oauthAccountTable.integrationId, ids),
      );
    const inbound = await this.deps.gmailInbound.states(
      rows.map((row) => row.account.integrationId),
    );
    return new Map(
      rows.map(
        ({
          account,
          appName,
          appScopes,
          provider,
          revocationEndpoint,
          pushTopic,
          pushServiceAccount,
          ownerName,
          ownerEmail,
        }) => [
          account.integrationId,
          {
            appId: account.appId,
            appName,
            provider,
            requestedScopes: splitScopes(appScopes),
            accountLabel: account.accountLabel,
            verified: account.accountId !== null,
            revokes: revocationEndpoint !== null,
            owner: { id: account.ownerId, name: ownerName || ownerEmail },
            grantedScopes: account.grantedScopes,
            missingScopes: splitScopes(appScopes).filter(
              (scope) => !account.grantedScopes.includes(scope),
            ),
            linkedAt: account.linkedAt,
            refreshedAt: account.refreshedAt,
            reconnectRequiredAt: account.reconnectRequiredAt,
            inbound: inbound.get(account.integrationId) ?? null,
            pushReady:
              provider === "google" &&
              pushTopic !== null &&
              pushServiceAccount !== null,
          },
        ],
      ),
    );
  }

  async ownerOf(
    integrationId: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const row = await this.#account(integrationId);
    return row && { id: row.account.ownerId, name: row.ownerName };
  }

  async startLink(
    input:
      | {
          appId: string;
          name?: string | undefined;
        }
      | { integrationId: string },
    session: { id: string; userId: string },
    origin: string,
  ): Promise<Result<{ url: string }, OAuthLinkError>> {
    let appId: string;
    let target: {
      integrationId: string | null;
      name: string;
    };
    if ("integrationId" in input) {
      const row = await this.#account(input.integrationId);
      if (row === undefined) return err({ type: "INTEGRATION_NOT_FOUND" });
      if (row.account.ownerId !== session.userId)
        return err({
          type: "NOT_ACCOUNT_OWNER",
          data: { owner: row.ownerName },
        });
      appId = row.account.appId;
      target = {
        integrationId: input.integrationId,
        name: row.integration.name,
      };
    } else {
      appId = input.appId;
      target = { integrationId: null, name: input.name?.trim() ?? "" };
      if (
        target.name !== "" &&
        (await this.deps.integrations.freeName(target.name)) !== target.name
      )
        return err({ type: "NAME_TAKEN" });
    }
    const app = await this.#app(appId);
    if (app.isErr()) return err(app.error);
    if (app.value.provider === "github" || app.value.provider === "gitlab")
      return err({
        type: "OAUTH_APP_INVALID",
        data: {
          message:
            "This app links GitHub or GitLab accounts to people. Use it under People.",
        },
      });
    return ok({
      url: await this.#authorize(app.value, session, origin, target),
    });
  }

  async identityApps(): Promise<Record<string, string>> {
    const rows = await this.deps.database
      .select({ id: oauthAppTable.id, provider: oauthAppTable.provider })
      .from(oauthAppTable)
      .where(inArray(oauthAppTable.provider, ["github", "gitlab"]))
      .orderBy(asc(oauthAppTable.name));
    const apps: Record<string, string> = {};
    for (const row of rows) apps[row.provider] ??= row.id;
    return apps;
  }

  async startIdentityLink(
    kind: "github" | "gitlab",
    session: { id: string; userId: string },
    origin: string,
  ): Promise<Result<{ url: string }, OAuthIdentityLinkError>> {
    const appId = (await this.identityApps())[kind];
    if (appId === undefined) return err({ type: "NO_SIGN_IN_APP" });
    const app = await this.#app(appId);
    if (app.isErr()) return err({ type: "NO_SIGN_IN_APP" });
    return ok({
      url: await this.#authorize(app.value, session, origin, {
        integrationId: null,
        name: "",
        identityKind: kind,
      }),
    });
  }

  async #authorize(
    app: AppRow,
    session: { id: string; userId: string },
    origin: string,
    target: {
      integrationId: string | null;
      name: string;
      identityKind?: string;
    },
  ): Promise<string> {
    const state = randomToken();
    const verifier = randomToken();
    const nonce = randomToken();
    const now = new Date();
    await this.deps.database
      .delete(oauthLinkStateTable)
      .where(lt(oauthLinkStateTable.expiresAt, now));
    await this.deps.database.insert(oauthLinkStateTable).values({
      stateHash: hashToken(state),
      sessionId: session.id,
      userId: session.userId,
      appId: app.id,
      ...target,
      verifierCiphertext: this.#seal(verifier, `${hashToken(state)}:verifier`),
      nonce,
      expiresAt: new Date(now.getTime() + STATE_TTL_MS),
    });
    return authorizationUrl({
      endpoint: app.authorizationEndpoint,
      clientId: app.clientId,
      redirectUri: oauthRedirectUri(origin),
      scopes: app.scopes,
      state,
      nonce: app.identity === "id_token" ? nonce : null,
      challenge: app.pkce ? pkceChallenge(verifier) : null,
      extraParameters: app.extraParameters,
    });
  }

  async complete(
    input: OAuthCompleteInput,
    session: { id: string; userId: string; name: string },
    origin: string,
  ): Promise<
    Result<
      { integrationId: string } | { identityKind: string },
      OAuthCompleteError
    >
  > {
    let identityKind: string | null = null;
    const fail = (
      reason: LinkFailure,
      message: string,
      integrationId: string | null = null,
    ) =>
      err({
        type: "LINK_FAILED" as const,
        data: {
          reason,
          message,
          integrationId,
          ...(identityKind === null ? {} : { identityKind }),
        },
      });
    const [state] = await this.deps.database
      .delete(oauthLinkStateTable)
      .where(eq(oauthLinkStateTable.stateHash, hashToken(input.state)))
      .returning();
    identityKind = state?.identityKind ?? null;
    if (
      state === undefined ||
      state.sessionId !== session.id ||
      state.userId !== session.userId ||
      state.expiresAt.getTime() < Date.now()
    )
      return fail(
        "state",
        "This sign-in link expired or belongs to another session. Start again.",
      );
    const target = state.integrationId;
    if (input.error !== undefined || input.code === undefined)
      return fail(
        "denied",
        input.error === "access_denied"
          ? "The sign-in was cancelled at the provider."
          : "The provider did not complete the sign-in.",
        target,
      );
    const app = await this.#app(state.appId);
    if (app.isErr())
      return fail("exchange", "The OAuth app was deleted.", target);
    const verifier = this.#open(
      state.verifierCiphertext,
      `${state.stateHash}:verifier`,
    );
    const tokens = await requestTokens(
      this.#fetch,
      app.value.tokenEndpoint,
      this.#client(app.value),
      {
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: oauthRedirectUri(origin),
        ...(app.value.pkce ? { code_verifier: verifier } : {}),
      },
    );
    if (tokens.isErr()) {
      if (
        tokens.error.type === "rejected" &&
        tokens.error.code === "invalid_client"
      )
        await this.#rejectClient(app.value.id);
      return fail(
        "exchange",
        tokens.error.type === "rejected"
          ? `The provider rejected the sign-in (${tokens.error.code}).`
          : tokens.error.message,
        target,
      );
    }
    const pending = `link:${state.stateHash}`;
    this.#remember(pending, tokens.value.accessToken);
    const discard = () => {
      this.#forget(pending);
    };
    const identity =
      app.value.identity === "id_token"
        ? idTokenIdentity(
            tokens.value.idToken,
            {
              clientId: app.value.clientId,
              issuer: app.value.issuerUrl,
              nonce: state.nonce,
            },
            {
              id: app.value.identityIdField,
              label: app.value.identityLabelField,
            },
          )
        : app.value.identity === "userinfo"
          ? await userinfoIdentity(
              this.#fetch,
              app.value.userinfoEndpoint,
              tokens.value.accessToken,
              {
                id: app.value.identityIdField,
                label: app.value.identityLabelField,
              },
            )
          : ok(null);
    if (identity.isErr()) {
      discard();
      return fail("identity", identity.error, target);
    }
    const account = identity.value;
    if (state.identityKind !== null) {
      discard();
      if (account === null)
        return fail("identity", "The provider did not return the account.");
      return this.#linkIdentity(
        state.identityKind,
        account,
        session.userId,
        fail,
      );
    }
    const existing = target === null ? undefined : await this.#account(target);
    if (target !== null) {
      if (existing === undefined) {
        discard();
        return fail("exchange", "The connection was deleted.", null);
      }
      if (existing.account.ownerId !== session.userId) {
        discard();
        return fail(
          "access_changed",
          `Only ${existing.ownerName} can change this account.`,
          target,
        );
      }
      if (
        existing.account.accountId !== null &&
        account !== null &&
        existing.account.accountId !== account.id
      ) {
        discard();
        return fail(
          "different_account",
          `Signed in as ${account.label}, but this connection is ${existing.account.accountLabel}. Nothing changed.`,
          target,
        );
      }
    }
    const refreshToken =
      tokens.value.refreshToken ??
      (existing?.account.refreshTokenCiphertext == null
        ? null
        : this.#open(
            existing.account.refreshTokenCiphertext,
            `${existing.account.integrationId}:refresh-token`,
          ));
    if (refreshToken === null && app.value.tokensExpire) {
      discard();
      return fail(
        "no_refresh_token",
        "The provider returned no refresh token.",
        target,
      );
    }
    const returned = this.#granted(app.value.provider, tokens.value.scope);
    const granted =
      returned ??
      (existing?.account.grantedScopes.length
        ? existing.account.grantedScopes
        : splitScopes(app.value.scopes));
    const label =
      account?.label ??
      existing?.account.accountLabel ??
      (state.name === "" ? app.value.name : state.name);
    const now = new Date();
    const expiresAt = this.#expiry(app.value, tokens.value, now);
    const alreadyLinked = async (error: unknown) => {
      if (
        violatedConstraint(error, "23503") ===
        "oauth_account_app_id_oauth_app_id_fkey"
      ) {
        discard();
        return fail("exchange", "The OAuth app was deleted.", null);
      }
      if (violatedConstraint(error, "23505") === INTEGRATION_NAME_INDEX) {
        discard();
        return fail(
          "access_changed",
          "Another connection took this name while you signed in. Start again.",
        );
      }
      if (
        violatedConstraint(error, "23505") !== "oauth_account_app_account_index"
      )
        throw error;
      discard();
      const [other] = await this.deps.database
        .select({ name: integrationTable.name })
        .from(oauthAccountTable)
        .innerJoin(
          integrationTable,
          eq(integrationTable.id, oauthAccountTable.integrationId),
        )
        .where(
          and(
            eq(oauthAccountTable.appId, app.value.id),
            eq(oauthAccountTable.accountId, account?.id ?? ""),
          ),
        );
      return fail(
        "already_linked",
        `This account is already linked as ${other?.name ?? "another connection"}.`,
        target,
      );
    };
    if (target !== null && existing !== undefined) {
      let updated: { id: string }[];
      try {
        updated = await this.deps.database
          .update(oauthAccountTable)
          .set({
            accessTokenCiphertext: this.#seal(
              tokens.value.accessToken,
              `${target}:access-token`,
            ),
            accessTokenExpiresAt: expiresAt,
            ...(tokens.value.refreshToken === null
              ? {}
              : {
                  refreshTokenCiphertext: this.#seal(
                    tokens.value.refreshToken,
                    `${target}:refresh-token`,
                  ),
                }),
            grantedScopes: granted,
            ...(account === null
              ? { accountId: null }
              : { accountId: account.id, accountLabel: account.label }),
            reconnectRequiredAt: null,
            refreshedAt: now,
            generation: sql`${oauthAccountTable.generation} + 1`,
          })
          .where(eq(oauthAccountTable.integrationId, target))
          .returning({ id: oauthAccountTable.integrationId });
      } catch (error) {
        return alreadyLinked(error);
      }
      discard();
      if (updated.length === 0)
        return fail("exchange", "The connection was deleted.", null);
      this.#remember(target, tokens.value.accessToken);
      this.#logRefresh(target, "reconnected");
      await this.deps.gmailInbound.rewatch(target);
      return ok({ integrationId: target });
    }
    const id = randomUUID();
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx.insert(integrationTable).values({
          id,
          kind: OAUTH_KIND,
          name:
            state.name === ""
              ? await this.deps.integrations.freeName(label, tx)
              : state.name,
          authMode: "oauth_account",
          credentialCiphertext: null,
          signingCiphertext: null,
          config: {},
        });
        await tx.insert(oauthAccountTable).values({
          integrationId: id,
          appId: app.value.id,
          ownerId: session.userId,
          accountId: account?.id ?? null,
          accountLabel: label,
          grantedScopes: granted,
          accessTokenCiphertext: this.#seal(
            tokens.value.accessToken,
            `${id}:access-token`,
          ),
          accessTokenExpiresAt: expiresAt,
          refreshTokenCiphertext:
            refreshToken === null
              ? null
              : this.#seal(refreshToken, `${id}:refresh-token`),
          generation: 1,
          refreshedAt: now,
        });
      });
    } catch (error) {
      return alreadyLinked(error);
    }
    discard();
    this.#remember(id, tokens.value.accessToken);
    this.deps.logger.info(
      { integrationId: id, appId: app.value.id, actorId: session.userId },
      "Linked OAuth account",
    );
    return ok({ integrationId: id });
  }

  async #linkIdentity(
    kind: string,
    account: { id: string; label: string },
    userId: string,
    fail: (
      reason: LinkFailure,
      message: string,
    ) => Result<never, OAuthCompleteError>,
  ): Promise<Result<{ identityKind: string }, OAuthCompleteError>> {
    const [inserted] = await this.deps.database
      .insert(externalIdentityTable)
      .values({
        kind,
        externalUserId: account.id,
        userId,
        handle: account.label,
        source: "signin",
      })
      .onConflictDoNothing()
      .returning();
    if (inserted !== undefined) {
      this.deps.logger.info(
        { kind, actorId: userId },
        "Linked an external account by sign-in",
      );
      return ok({ identityKind: kind });
    }
    const [existing] = await this.deps.database
      .select({ userId: externalIdentityTable.userId, name: userTable.name })
      .from(externalIdentityTable)
      .innerJoin(userTable, eq(userTable.id, externalIdentityTable.userId))
      .where(
        and(
          eq(externalIdentityTable.kind, kind),
          eq(externalIdentityTable.externalUserId, account.id),
        ),
      );
    if (existing === undefined || existing.userId === userId)
      return ok({ identityKind: kind });
    return fail(
      "already_linked",
      `${account.label} is already linked to ${existing.name}. Remove it under People to link it to you.`,
    );
  }

  #expiry(app: AppRow, tokens: TokenSet, now: Date): Date | null {
    if (!app.tokensExpire && tokens.expiresIn === null) return null;
    return new Date(
      now.getTime() + (tokens.expiresIn ?? DEFAULT_LIFETIME_S) * 1000,
    );
  }

  #remember(key: string, accessToken: string) {
    this.#forget(key);
    this.deps.secrets.redactor.add(OAUTH_KIND, accessToken);
    this.#redacted.set(key, accessToken);
  }

  #storedTokens(
    account: AccountRow,
  ): Pick<TokenSet, "accessToken" | "refreshToken"> {
    const id = account.integrationId;
    return {
      accessToken: this.#open(
        account.accessTokenCiphertext,
        `${id}:access-token`,
      ),
      refreshToken:
        account.refreshTokenCiphertext === null
          ? null
          : this.#open(account.refreshTokenCiphertext, `${id}:refresh-token`),
    };
  }

  #forget(key: string) {
    const previous = this.#redacted.get(key);
    if (previous === undefined) return;
    this.#redacted.delete(key);
    if (![...this.#redacted.values()].includes(previous))
      this.deps.secrets.redactor.remove(previous);
  }

  async #revoke(
    app: AppRow,
    tokens: Pick<TokenSet, "accessToken" | "refreshToken">,
  ) {
    if (app.revocationEndpoint === null) return;
    const client = this.#client(app);
    if (tokens.refreshToken !== null)
      await revokeToken(
        this.#fetch,
        app.revocationEndpoint,
        client,
        tokens.refreshToken,
        "refresh_token",
      );
    await revokeToken(
      this.#fetch,
      app.revocationEndpoint,
      client,
      tokens.accessToken,
      "access_token",
    );
  }

  async #rejectClient(appId: string) {
    await this.deps.database
      .update(oauthAppTable)
      .set({ credentialsRejectedAt: new Date() })
      .where(eq(oauthAppTable.id, appId));
  }

  #logRefresh(integrationId: string, outcome: string) {
    this.deps.logger.info({ integrationId, outcome }, "OAuth account refresh");
  }

  async accessToken(
    integrationId: string,
    rejected?: string,
  ): Promise<Result<OAuthAccessToken, string>> {
    const running = this.#refreshing.get(integrationId);
    if (running) return running;
    const row = await this.#account(integrationId);
    if (row === undefined) return err("The account connection was unlinked.");
    const { account } = row;
    if (account.reconnectRequiredAt !== null)
      return err(
        "The account needs to be reconnected in Settings > Integrations.",
      );
    const current = this.#open(
      account.accessTokenCiphertext,
      `${integrationId}:access-token`,
    );
    if (
      current !== rejected &&
      (account.accessTokenExpiresAt === null ||
        account.accessTokenExpiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS)
    ) {
      this.#remember(integrationId, current);
      return ok({ token: current, expiresAt: account.accessTokenExpiresAt });
    }
    const refresh = this.#refresh(account, rejected).finally(() => {
      this.#refreshing.delete(integrationId);
    });
    this.#refreshing.set(integrationId, refresh);
    return refresh;
  }

  async #refresh(
    account: AccountRow,
    rejected?: string,
  ): Promise<Result<OAuthAccessToken, string>> {
    const id = account.integrationId;
    return this.deps.database.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`oauth-refresh:${id}`}, 0))`,
      );
      const [current] = await tx
        .select()
        .from(oauthAccountTable)
        .where(eq(oauthAccountTable.integrationId, id));
      if (current === undefined)
        return err("The account connection was unlinked.");
      if (current.reconnectRequiredAt !== null)
        return err(
          "The account needs to be reconnected in Settings > Integrations.",
        );
      const stored = this.#open(
        current.accessTokenCiphertext,
        `${id}:access-token`,
      );
      if (
        current.generation !== account.generation &&
        stored !== rejected &&
        (current.accessTokenExpiresAt === null ||
          current.accessTokenExpiresAt.getTime() - Date.now() >
            REFRESH_MARGIN_MS)
      ) {
        const token = stored;
        this.#remember(id, token);
        return ok({ token, expiresAt: current.accessTokenExpiresAt });
      }
      if (current.refreshTokenCiphertext === null)
        return this.#needsReconnect(tx, current, "no refresh token");
      const [app] = await tx
        .select()
        .from(oauthAppTable)
        .where(eq(oauthAppTable.id, current.appId))
        .for("share");
      if (app === undefined) return err("The OAuth app was deleted.");
      const [settled] = await tx
        .select({
          generation: oauthAccountTable.generation,
          reconnectRequiredAt: oauthAccountTable.reconnectRequiredAt,
        })
        .from(oauthAccountTable)
        .where(eq(oauthAccountTable.integrationId, id));
      if (
        settled?.generation !== current.generation ||
        settled.reconnectRequiredAt !== null
      )
        return err("The account connection changed. Try again.");
      const refreshToken = this.#open(
        current.refreshTokenCiphertext,
        `${id}:refresh-token`,
      );
      const tokens = await requestTokens(
        this.#fetch,
        app.tokenEndpoint,
        this.#client(app),
        { grant_type: "refresh_token", refresh_token: refreshToken },
      );
      if (tokens.isErr()) {
        if (tokens.error.type === "rejected") {
          if (RECONNECT_CODES.has(tokens.error.code))
            return this.#needsReconnect(tx, current, tokens.error.code);
          if (tokens.error.code === "invalid_client") {
            await tx
              .update(oauthAppTable)
              .set({ credentialsRejectedAt: new Date() })
              .where(eq(oauthAppTable.id, app.id));
            this.#logRefresh(id, "client rejected");
            return err(
              "The provider rejected the OAuth app credentials. Check the app in Settings > Integrations > OAuth apps.",
            );
          }
          this.#logRefresh(id, tokens.error.code);
          return err(
            `The provider rejected the token refresh (${tokens.error.code}).`,
          );
        }
        this.#logRefresh(id, "failed");
        return err(tokens.error.message);
      }
      const now = new Date();
      const expiresAt = this.#expiry(app, tokens.value, now);
      const [saved] = await tx
        .update(oauthAccountTable)
        .set({
          accessTokenCiphertext: this.#seal(
            tokens.value.accessToken,
            `${id}:access-token`,
          ),
          accessTokenExpiresAt: expiresAt,
          ...(tokens.value.refreshToken === null
            ? {}
            : {
                refreshTokenCiphertext: this.#seal(
                  tokens.value.refreshToken,
                  `${id}:refresh-token`,
                ),
              }),
          ...(tokens.value.scope === null
            ? {}
            : {
                grantedScopes: this.#granted(app.provider, tokens.value.scope),
              }),
          refreshedAt: now,
          generation: current.generation + 1,
        })
        .where(
          and(
            eq(oauthAccountTable.integrationId, id),
            eq(oauthAccountTable.generation, current.generation),
          ),
        )
        .returning({ id: oauthAccountTable.integrationId });
      if (saved === undefined) {
        const [live] = await tx
          .select({ id: oauthAccountTable.integrationId })
          .from(oauthAccountTable)
          .where(eq(oauthAccountTable.integrationId, id));
        if (live === undefined) await this.#revoke(app, tokens.value);
        this.#logRefresh(id, "discarded");
        return err("The account connection changed. Try again.");
      }
      this.#remember(id, tokens.value.accessToken);
      this.#logRefresh(id, "refreshed");
      return ok({ token: tokens.value.accessToken, expiresAt });
    });
  }

  async #needsReconnect(
    tx: Parameters<Parameters<Deps["database"]["transaction"]>[0]>[0],
    account: AccountRow,
    code: string,
  ): Promise<Result<OAuthAccessToken, string>> {
    await tx
      .update(oauthAccountTable)
      .set({ reconnectRequiredAt: new Date(), refreshTokenCiphertext: null })
      .where(
        and(
          eq(oauthAccountTable.integrationId, account.integrationId),
          eq(oauthAccountTable.generation, account.generation),
        ),
      );
    await tx
      .update(gmailWatchTable)
      .set({
        expiresAt: null,
        pausedAt: sql`coalesce(${gmailWatchTable.pausedAt}, now())`,
      })
      .where(eq(gmailWatchTable.integrationId, account.integrationId));
    this.#logRefresh(account.integrationId, code);
    return err(
      "The provider rejected the refresh token. The account needs to be reconnected in Settings > Integrations.",
    );
  }

  async unlink(
    integrationId: string,
    actor: ScopeActor & { kind: "person" },
  ): Promise<
    Result<
      void,
      | { type: "INTEGRATION_NOT_FOUND" }
      | { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } }
    >
  > {
    const row = await this.#account(integrationId);
    if (row === undefined) return err({ type: "INTEGRATION_NOT_FOUND" });
    if (row.account.ownerId !== actor.id)
      return err({ type: "NOT_ACCOUNT_OWNER", data: { owner: row.ownerName } });
    await this.#unlink(integrationId, actor);
    return ok(undefined);
  }

  async #unlink(integrationId: string, actor: ScopeActor): Promise<void> {
    const row = await this.#account(integrationId);
    if (row === undefined) return;
    await this.deps.gmailInbound.stopWatch(integrationId);
    const revocation = await this.deps.database.transaction(async (tx) => {
      const [app] = await tx
        .select()
        .from(oauthAppTable)
        .where(eq(oauthAppTable.id, row.account.appId))
        .for("share");
      const [account] = await tx
        .select()
        .from(oauthAccountTable)
        .where(eq(oauthAccountTable.integrationId, integrationId));
      return app === undefined ||
        account === undefined ||
        account.reconnectRequiredAt !== null
        ? null
        : { app, tokens: this.#storedTokens(account) };
    });
    (await this.deps.integrations.delete(integrationId, actor)).match(
      () => undefined,
      () => undefined,
    );
    this.#forget(integrationId);
    if (revocation === null) return;
    await this.#revoke(revocation.app, revocation.tokens);
    this.deps.logger.info({ integrationId }, "Unlinked OAuth account");
  }

  async verifyKey(): Promise<void> {
    const apps = await this.deps.database
      .select({
        id: oauthAppTable.id,
        secret: oauthAppTable.clientSecretCiphertext,
      })
      .from(oauthAppTable);
    for (const app of apps)
      if (app.secret !== null)
        this.#open(app.secret, `${app.id}:client-secret`);
    const accounts = await this.deps.database
      .select({
        id: oauthAccountTable.integrationId,
        refresh: oauthAccountTable.refreshTokenCiphertext,
      })
      .from(oauthAccountTable);
    for (const account of accounts)
      if (account.refresh !== null)
        this.#open(account.refresh, `${account.id}:refresh-token`);
  }
}

function appResourceOrigins(app: {
  provider: OAuthProvider;
  resourceOrigins: string[];
}): string[] {
  return app.provider === "google"
    ? GOOGLE_RESOURCE_ORIGINS
    : app.resourceOrigins;
}

function parseResourceOrigins(text: string): Result<string[], string> {
  const origins: string[] = [];
  for (const item of text.split(/[\s,]+/).filter((part) => part !== "")) {
    const url = URL.canParse(item) ? new URL(item) : undefined;
    // Validates the shape of an administrator-entered origin, not a secret.
    // bearer:disable javascript_lang_observable_timing
    if (
      url?.protocol !== "https:" ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== "" ||
      url.pathname !== "/" ||
      /\/./.test(item.replace(/^https:\/\//i, ""))
    )
      return err(
        `${item} is not an HTTPS origin. Enter origins such as https://api.example.com, without a path or port.`,
      );
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return origins.length > 20
    ? err("Enter at most 20 resource origins.")
    : ok(origins);
}
