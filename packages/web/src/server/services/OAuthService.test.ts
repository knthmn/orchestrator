import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  ok as executed,
  err as runnerError,
  FileError,
} from "@earendil-works/pi-durable/env";
import { eq, isNotNull } from "drizzle-orm";
import pino from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { sessionTable, userTable } from "@/server/database/auth.schema";
import {
  integrationGrantTable,
  externalIdentityTable,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
  oauthLinkStateTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import {
  type FakeAccount,
  FAKE_ISSUER,
  type FakeOAuthProvider,
  startFakeOAuthProvider,
} from "@/server/integrations/testFakeOAuthProvider";
import { MachineWaitError } from "@/server/machines/MachineCapacity";
import { runOAuthCommand } from "@/server/services/oauthCommands";
import {
  seededAgent,
  useTestDependencies,
  completeConnection,
} from "@/server/testUtils";

const origin = "https://app.example.test";
const ann: FakeAccount = { sub: "ann-1", email: "ann@example.test" };
const bob: FakeAccount = { sub: "bob-2", email: "bob@example.test" };

describe("OAuthService", () => {
  const { getContainer } = useTestDependencies();
  let cradle: Cradle;
  let provider: FakeOAuthProvider;
  const people = [
    { id: "oauth-user-1", name: "Ann Example", session: "oauth-session-1" },
    { id: "oauth-user-2", name: "Bob Example", session: "oauth-session-2" },
  ] as const;
  const [first, second] = people;
  const session = (person: (typeof people)[number]) => ({
    id: person.session,
    userId: person.id,
    name: person.name,
  });

  beforeEach(async () => {
    cradle = getContainer().cradle;
    provider = startFakeOAuthProvider();
    cradle.oauth.fetch = provider.fetch;
    const now = new Date();
    for (const person of people) {
      await cradle.database.insert(userTable).values({
        id: person.id,
        name: person.name,
        email: `${person.id}@example.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      await cradle.database.insert(sessionTable).values({
        id: person.session,
        userId: person.id,
        token: `${person.session}-token`,
        expiresAt: new Date(now.getTime() + 3_600_000),
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  afterEach(async () => {
    await cradle.agentSessions.close();
    await cradle.durableStorage.close();
    const { database } = cradle;
    await database
      .delete(oauthLinkStateTable)
      .where(isNotNull(oauthLinkStateTable.stateHash));
    await database.delete(triggerTable).where(isNotNull(triggerTable.id));
    await database
      .delete(integrationTable)
      .where(isNotNull(integrationTable.id));
    await database.delete(oauthAppTable).where(isNotNull(oauthAppTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    await database.delete(scopeTable).where(isNotNull(scopeTable.id));
    for (const person of people) {
      await database
        .delete(sessionTable)
        .where(eq(sessionTable.userId, person.id));
      await database.delete(userTable).where(eq(userTable.id, person.id));
    }
  });

  async function createApp(
    overrides: Partial<Parameters<Cradle["oauth"]["createApp"]>[0]> = {},
  ) {
    return (
      await cradle.oauth.createApp({
        name: "Fake Provider",
        issuerUrl: FAKE_ISSUER,
        clientId: "synthetic-client",
        clientSecret: "synthetic-client-secret",
        scopes: "openid email files.read",
        clientAuth: "header",
        pkce: true,
        extraParameters: [{ name: "access_type", value: "offline" }],
        identity: "id_token",
        identityIdField: "sub",
        identityLabelField: "email",
        tokensExpire: true,
        ...overrides,
      })
    )._unsafeUnwrap().appId;
  }

  async function link(
    appId: string,
    scopeId: string,
    account: FakeAccount,
    person: (typeof people)[number] = first,
  ) {
    const started = (
      await cradle.oauth.startLink({ appId }, session(person), origin)
    )._unsafeUnwrap();
    const { code, state } = provider.authorize(started.url, account);
    const linked = await completeConnection(
      cradle,
      { code, state },
      session(person),
      origin,
    );
    if (linked.isOk())
      (
        await cradle.integrations.grant(
          linked.value.integrationId,
          [{ kind: "scope", id: scopeId }],
          "native",
          { kind: "person", id: person.id, name: person.name },
        )
      )._unsafeUnwrap();
    return linked;
  }

  async function reconnect(
    integrationId: string,
    account: FakeAccount,
    person: (typeof people)[number] = first,
  ) {
    const started = (
      await cradle.oauth.startLink({ integrationId }, session(person), origin)
    )._unsafeUnwrap();
    const { code, state } = provider.authorize(started.url, account);
    return completeConnection(cradle, { code, state }, session(person), origin);
  }

  async function account(integrationId: string) {
    const [row] = await cradle.database
      .select()
      .from(oauthAccountTable)
      .where(eq(oauthAccountTable.integrationId, integrationId));
    return row;
  }

  it("discovers endpoints, links an account with PKCE and keeps secrets encrypted", async () => {
    const appId = await createApp();
    const [app] = await cradle.database
      .select()
      .from(oauthAppTable)
      .where(eq(oauthAppTable.id, appId));
    expect(app).toMatchObject({
      authorizationEndpoint: `${FAKE_ISSUER}/authorize`,
      tokenEndpoint: `${FAKE_ISSUER}/token`,
      revocationEndpoint: `${FAKE_ISSUER}/revoke`,
    });
    expect(app?.clientSecretCiphertext).not.toContain(
      "synthetic-client-secret",
    );
    const started = (
      await cradle.oauth.startLink({ appId }, session(first), origin)
    )._unsafeUnwrap();
    const url = new URL(started.url);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("redirect_uri")).toBe(
      `${origin}/oauth/callback`,
    );
    const { code, state } = provider.authorize(started.url, ann);
    const { integrationId } = (
      await completeConnection(cradle, { code, state }, session(first), origin)
    )._unsafeUnwrap();
    const row = await account(integrationId);
    expect(row).toMatchObject({
      accountId: "ann-1",
      accountLabel: "ann@example.test",
      ownerId: first.id,
    });
    const [refresh] = [...provider.refreshTokens.keys()];
    expect(row?.refreshTokenCiphertext).not.toContain(refresh ?? "missing");
    const [integration] = await cradle.database
      .select()
      .from(integrationTable)
      .where(eq(integrationTable.id, integrationId));
    expect(integration).toMatchObject({
      name: "ann@example.test",
      kind: "oauth",
      authMode: "oauth_account",
    });
    expect(provider.seenSecrets).toContain("synthetic-client-secret");
  });

  it("links a GitHub account to the signed-in person and refuses one linked to someone else", async () => {
    const github = (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.href === "https://github.com/login/oauth/access_token")
        return provider.fetch(`${FAKE_ISSUER}/token`, init);
      if (url.href === "https://api.github.com/user")
        return provider
          .fetch(`${FAKE_ISSUER}/userinfo`, init)
          .then(async (response) => {
            const body = (await response.json()) as { id: string };
            return Response.json({
              id: Number(body.id),
              login: `octo-${body.id}`,
            });
          });
      return Promise.resolve(new Response("", { status: 404 }));
    };
    cradle.oauth.fetch = github;
    expect(
      (
        await cradle.oauth.startIdentityLink("github", session(first), origin)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NO_SIGN_IN_APP" });
    const appId = (
      await cradle.oauth.createApp({
        provider: "github",
        name: "GitHub",
        clientId: "synthetic-client",
        clientSecret: "synthetic-client-secret",
        scopes: "repo",
        clientAuth: "header",
        pkce: false,
        extraParameters: [],
        identity: "none",
        identityIdField: "",
        identityLabelField: "",
        tokensExpire: true,
      })
    )._unsafeUnwrap().appId;
    expect(await cradle.oauth.identityApps()).toEqual({ github: appId });
    expect(
      (
        await cradle.oauth.startLink({ appId }, session(first), origin)
      )._unsafeUnwrapErr().type,
    ).toBe("OAUTH_APP_INVALID");
    const signIn = async (person: (typeof people)[number], sub: string) => {
      const { url } = (
        await cradle.oauth.startIdentityLink("github", session(person), origin)
      )._unsafeUnwrap();
      expect(new URL(url).origin).toBe("https://github.com");
      const { code, state } = provider.authorize(url, {
        sub,
        email: `${sub}@example.test`,
      });
      return cradle.oauth.complete({ code, state }, session(person), origin);
    };
    expect((await signIn(first, "501"))._unsafeUnwrap()).toEqual({
      identityKind: "github",
    });
    expect((await signIn(first, "501"))._unsafeUnwrap()).toEqual({
      identityKind: "github",
    });
    expect((await signIn(second, "501"))._unsafeUnwrapErr()).toEqual({
      type: "LINK_FAILED",
      data: {
        reason: "already_linked",
        message: `octo-501 is already linked to ${first.name}. Remove it under People to link it to you.`,
        integrationId: null,
        identityKind: "github",
      },
    });
    expect(
      await cradle.database
        .select()
        .from(externalIdentityTable)
        .where(eq(externalIdentityTable.kind, "github")),
    ).toMatchObject([
      {
        externalUserId: "501",
        userId: first.id,
        handle: "octo-501",
        source: "signin",
      },
    ]);
    expect(
      await cradle.database
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.kind, "oauth")),
    ).toEqual([]);
    await cradle.database
      .delete(externalIdentityTable)
      .where(eq(externalIdentityTable.kind, "github"));
  });

  it("links a GitLab account by the ID token's subject", async () => {
    cradle.oauth.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.href !== "https://gitlab.com/oauth/token")
        return new Response("", { status: 404 });
      const response = await provider.fetch(`${FAKE_ISSUER}/token`, init);
      const body = (await response.json()) as { id_token?: string };
      const [header, payload] = (body.id_token ?? "").split(".");
      const claims = JSON.parse(
        Buffer.from(payload ?? "", "base64url").toString(),
      ) as Record<string, unknown>;
      const rewritten = Buffer.from(
        JSON.stringify({
          ...claims,
          iss: "https://gitlab.com",
          nickname: `user-${String(claims["sub"])}`,
        }),
      ).toString("base64url");
      return Response.json({
        ...body,
        id_token: `${header ?? ""}.${rewritten}.`,
      });
    };
    (
      await cradle.oauth.createApp({
        provider: "gitlab",
        name: "GitLab",
        clientId: "synthetic-client",
        clientSecret: "synthetic-client-secret",
        scopes: "",
        clientAuth: "header",
        pkce: false,
        extraParameters: [],
        identity: "none",
        identityIdField: "",
        identityLabelField: "",
        tokensExpire: true,
      })
    )._unsafeUnwrap();
    const { url } = (
      await cradle.oauth.startIdentityLink("gitlab", session(first), origin)
    )._unsafeUnwrap();
    expect(new URL(url).origin).toBe("https://gitlab.com");
    expect(new URL(url).searchParams.get("scope")).toBe("openid");
    const { code, state } = provider.authorize(url, {
      sub: "7710042",
      email: "cara@example.test",
    });
    expect(
      (
        await cradle.oauth.complete({ code, state }, session(first), origin)
      )._unsafeUnwrap(),
    ).toEqual({ identityKind: "gitlab" });
    expect(
      await cradle.database
        .select()
        .from(externalIdentityTable)
        .where(eq(externalIdentityTable.kind, "gitlab")),
    ).toMatchObject([
      {
        externalUserId: "7710042",
        userId: first.id,
        handle: "user-7710042",
        source: "signin",
      },
    ]);
    expect(
      await cradle.database
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.kind, "oauth")),
    ).toEqual([]);
    await cradle.database
      .delete(externalIdentityTable)
      .where(eq(externalIdentityTable.kind, "gitlab"));
  });

  it("rejects replayed, expired and other-session states", async () => {
    const appId = await createApp();
    const start = async () =>
      (
        await cradle.oauth.startLink({ appId }, session(first), origin)
      )._unsafeUnwrap().url;
    const firstUrl = await start();
    const granted = provider.authorize(firstUrl, ann);
    (
      await completeConnection(cradle, granted, session(first), origin)
    )._unsafeUnwrap();
    const replay = await completeConnection(
      cradle,
      granted,
      session(first),
      origin,
    );
    expect(replay._unsafeUnwrapErr().data.reason).toBe("state");

    const other = provider.authorize(await start(), bob);
    expect(
      (
        await completeConnection(cradle, other, session(second), origin)
      )._unsafeUnwrapErr().data.reason,
    ).toBe("state");
    expect(
      (
        await completeConnection(cradle, other, session(first), origin)
      )._unsafeUnwrapErr().data.reason,
    ).toBe("state");

    const expired = provider.authorize(await start(), bob);
    await cradle.database
      .update(oauthLinkStateTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(isNotNull(oauthLinkStateTable.stateHash));
    expect(
      (
        await completeConnection(cradle, expired, session(first), origin)
      )._unsafeUnwrapErr().data.reason,
    ).toBe("state");
    expect(provider.calls.token).toBe(1);
  });

  it("requires a refresh token unless tokens do not expire", async () => {
    provider.options.issueRefreshToken = false;
    const root = await cradle.scopes.first();
    const expiring = await createApp();
    const failed = await link(expiring, root.id, ann);
    expect(failed._unsafeUnwrapErr().data).toMatchObject({
      reason: "no_refresh_token",
      message: "The provider returned no refresh token.",
    });
    expect(provider.calls.revoke).toBe(0);
    expect(await cradle.database.select().from(oauthAccountTable)).toEqual([]);
    const lasting = await createApp({ name: "Lasting", tokensExpire: false });
    provider.options.expiresIn = null;
    const { integrationId } = (
      await link(lasting, root.id, ann)
    )._unsafeUnwrap();
    expect((await account(integrationId))?.accessTokenExpiresAt).toBeNull();
    expect((await cradle.oauth.accessToken(integrationId)).isOk()).toBe(true);
  });

  it("never lets a different account replace a verified connection and blocks duplicate links", async () => {
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    const before = await account(integrationId);
    const result = await reconnect(integrationId, bob);
    expect(result._unsafeUnwrapErr().data).toMatchObject({
      reason: "different_account",
      message:
        "Signed in as bob@example.test, but this connection is ann@example.test. Nothing changed.",
    });
    expect(await account(integrationId)).toEqual(before);
    const duplicate = await link(appId, root.id, ann, second);
    expect(duplicate._unsafeUnwrapErr().data).toMatchObject({
      reason: "already_linked",
      message: "This account is already linked as ann@example.test.",
    });
    expect(
      (
        await cradle.oauth.startLink({ integrationId }, session(second), origin)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ACCOUNT_OWNER", data: { owner: "Ann Example" } });
    expect(
      (
        await cradle.oauth.unlink(integrationId, {
          kind: "person",
          id: second.id,
          name: second.name,
        })
      ).isErr(),
    ).toBe(true);
  });

  it("links unverified accounts without identity lookup and reads userinfo fields", async () => {
    const root = await cradle.scopes.first();
    const plain = await createApp({
      name: "Plain",
      identity: "none",
      scopes: "files.read",
    });
    const { integrationId } = (await link(plain, root.id, ann))._unsafeUnwrap();
    expect(await account(integrationId)).toMatchObject({
      accountId: null,
      accountLabel: "Plain",
    });
    expect((await reconnect(integrationId, bob)).isOk()).toBe(true);
    expect((await account(integrationId))?.accountId).toBeNull();
    const info = await createApp({
      name: "Info",
      identity: "userinfo",
      scopes: "files.read",
      identityIdField: "id",
      identityLabelField: "profile.email",
    });
    const linked = (await link(info, root.id, bob))._unsafeUnwrap();
    expect(await account(linked.integrationId)).toMatchObject({
      accountId: "bob-2",
      accountLabel: "bob@example.test",
    });
    const other = (await link(info, root.id, ann))._unsafeUnwrap();
    await cradle.database
      .update(oauthAccountTable)
      .set({ accountId: null })
      .where(eq(oauthAccountTable.integrationId, other.integrationId));
    expect(
      (await reconnect(other.integrationId, bob))._unsafeUnwrapErr().data,
    ).toMatchObject({
      reason: "already_linked",
      message: "This account is already linked as bob@example.test.",
    });
    expect((await account(other.integrationId))?.accountId).toBeNull();
  });

  it("fails a reconnect whose connection was unlinked during the sign-in", async () => {
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    provider.options.afterCodeExchange = async () => {
      await cradle.database
        .delete(integrationTable)
        .where(eq(integrationTable.id, integrationId));
    };
    expect(
      (await reconnect(integrationId, ann))._unsafeUnwrapErr().data,
    ).toMatchObject({
      reason: "exchange",
      message: "The connection was deleted.",
    });
    expect(await account(integrationId)).toBeUndefined();
  });

  it("redacts only the current access token of each connection", async () => {
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    const { redactor } = cradle.secrets;
    const original = (
      await cradle.oauth.accessToken(integrationId)
    )._unsafeUnwrap().token;
    expect(redactor.redact(original)).not.toContain(original);
    await cradle.database
      .update(oauthAccountTable)
      .set({ accessTokenExpiresAt: new Date() })
      .where(eq(oauthAccountTable.integrationId, integrationId));
    const next = (await cradle.oauth.accessToken(integrationId))._unsafeUnwrap()
      .token;
    expect(next).not.toBe(original);
    expect(redactor.redact(next)).not.toContain(next);
    expect(redactor.redact(original)).toBe(original);
    (
      await cradle.oauth.unlink(integrationId, {
        kind: "person",
        id: first.id,
        name: first.name,
      })
    )._unsafeUnwrap();
    expect(redactor.redact(next)).toBe(next);
    const shared = "access-shared-synthetic";
    provider.options.fixedAccessToken = shared;
    const plain = await createApp({ name: "Plain", identity: "none" });
    const one = (await link(plain, root.id, ann))._unsafeUnwrap().integrationId;
    const two = (await link(plain, root.id, ann))._unsafeUnwrap().integrationId;
    (await reconnect(one, ann))._unsafeUnwrap();
    expect(redactor.redact(shared)).not.toContain(shared);
    await cradle.database
      .update(oauthAccountTable)
      .set({ reconnectRequiredAt: new Date(), refreshTokenCiphertext: null })
      .where(eq(oauthAccountTable.integrationId, one));
    provider.options.issueRefreshToken = false;
    expect((await reconnect(one, ann)).isErr()).toBe(true);
    expect(redactor.redact(shared)).not.toContain(shared);
    (
      await cradle.oauth.unlink(one, {
        kind: "person",
        id: first.id,
        name: first.name,
      })
    )._unsafeUnwrap();
    expect(redactor.redact(shared)).not.toContain(shared);
    (
      await cradle.oauth.unlink(two, {
        kind: "person",
        id: first.id,
        name: first.name,
      })
    )._unsafeUnwrap();
    expect(redactor.redact(shared)).toBe(shared);
  });

  it("refreshes once for concurrent callers and saves rotated refresh tokens", async () => {
    provider.options.rotateRefreshTokens = true;
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    await cradle.database
      .update(oauthAccountTable)
      .set({ accessTokenExpiresAt: new Date(Date.now() + 60_000) })
      .where(eq(oauthAccountTable.integrationId, integrationId));
    const before = await account(integrationId);
    const gate = Promise.withResolvers<undefined>();
    provider.options.refreshGate = gate.promise;
    const open = () => {
      gate.resolve(undefined);
    };
    const calls = [
      cradle.oauth.accessToken(integrationId),
      cradle.oauth.accessToken(integrationId),
    ];
    await vi.waitFor(() => {
      expect(provider.calls.refresh).toBe(1);
    });
    open();
    const [a, b] = await Promise.all(calls);
    expect(a?._unsafeUnwrap().token).toBe(b?._unsafeUnwrap().token);
    expect(provider.calls.refresh).toBe(1);
    const after = await account(integrationId);
    expect(after?.refreshTokenCiphertext).not.toBe(
      before?.refreshTokenCiphertext,
    );
    expect(after?.generation).toBe((before?.generation ?? 0) + 1);
    expect(provider.refreshTokens.size).toBe(1);
  });

  it("sets reconnect required on a rejected refresh and clears it on reconnect", async () => {
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    await cradle.database
      .update(oauthAccountTable)
      .set({ accessTokenExpiresAt: new Date() })
      .where(eq(oauthAccountTable.integrationId, integrationId));
    provider.options.refreshError = "temporarily_unavailable";
    expect((await cradle.oauth.accessToken(integrationId)).isErr()).toBe(true);
    expect((await account(integrationId))?.reconnectRequiredAt).toBeNull();
    provider.options.refreshError = "invalid_grant";
    expect((await cradle.oauth.accessToken(integrationId)).isErr()).toBe(true);
    expect((await account(integrationId))?.reconnectRequiredAt).toBeInstanceOf(
      Date,
    );
    expect((await account(integrationId))?.refreshTokenCiphertext).toBeNull();
    provider.options.refreshError = null;
    provider.options.issueRefreshToken = false;
    expect(
      (await reconnect(integrationId, ann))._unsafeUnwrapErr().data,
    ).toMatchObject({ reason: "no_refresh_token" });
    provider.options.issueRefreshToken = true;
    (await reconnect(integrationId, ann))._unsafeUnwrap();
    expect((await account(integrationId))?.reconnectRequiredAt).toBeNull();
    provider.options.issueRefreshToken = false;
    const refresh = (await account(integrationId))?.refreshTokenCiphertext;
    (await reconnect(integrationId, ann))._unsafeUnwrap();
    expect(await account(integrationId)).toMatchObject({
      reconnectRequiredAt: null,
      refreshTokenCiphertext: refresh,
    });
  });

  it("marks the app when the provider rejects its client credentials", async () => {
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    await cradle.database
      .update(oauthAccountTable)
      .set({ accessTokenExpiresAt: new Date() })
      .where(eq(oauthAccountTable.integrationId, integrationId));
    provider.options.clientSecret = "rotated";
    expect((await cradle.oauth.accessToken(integrationId)).isErr()).toBe(true);
    const [app] = await cradle.oauth.listApps(origin);
    expect(app?.credentialsRejectedAt).toBeInstanceOf(Date);
    expect((await account(integrationId))?.reconnectRequiredAt).toBeNull();
  });

  it("discards a late refresh, revoking it only when the connection is gone", async () => {
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    const expire = () =>
      cradle.database
        .update(oauthAccountTable)
        .set({ accessTokenExpiresAt: new Date() })
        .where(eq(oauthAccountTable.integrationId, integrationId));
    const gated = async (during: () => Promise<unknown>) => {
      const gate = Promise.withResolvers<undefined>();
      provider.options.refreshGate = gate.promise;
      const before = provider.calls.refresh;
      const pending = cradle.oauth.accessToken(integrationId);
      await vi.waitFor(() => {
        expect(provider.calls.refresh).toBe(before + 1);
      });
      await during();
      gate.resolve(undefined);
      const result = await pending;
      provider.options.refreshGate = null;
      return result;
    };
    await expire();
    const reconnected = await gated(() =>
      cradle.database
        .update(oauthAccountTable)
        .set({ generation: 99 })
        .where(eq(oauthAccountTable.integrationId, integrationId)),
    );
    expect(reconnected.isErr()).toBe(true);
    expect(provider.calls.revoke).toBe(0);
    expect((await account(integrationId))?.generation).toBe(99);
    await expire();
    const unlinked = await gated(() =>
      cradle.database
        .delete(integrationTable)
        .where(eq(integrationTable.id, integrationId)),
    );
    expect(unlinked.isErr()).toBe(true);
    expect(provider.calls.revoke).toBeGreaterThan(0);
    expect(await account(integrationId)).toBeUndefined();
  });

  it("requires reconnect after breaking app edits and unlinks all connections on delete", async () => {
    const appId = await createApp();
    const root = await cradle.scopes.first();
    const { integrationId } = (await link(appId, root.id, ann))._unsafeUnwrap();
    const [app] = await cradle.oauth.listApps(origin);
    if (!app) throw new Error("missing app");
    const base = {
      appId,
      name: app.name,
      issuerUrl: app.issuerUrl ?? "",
      clientId: app.clientId,
      scopes: `${app.scopes} files.write`,
      authorizationEndpoint: app.authorizationEndpoint,
      tokenEndpoint: app.tokenEndpoint,
      revocationEndpoint: app.revocationEndpoint ?? "",
      userinfoEndpoint: app.userinfoEndpoint ?? "",
      clientAuth: app.clientAuth,
      pkce: app.pkce,
      extraParameters: app.extraParameters,
      identity: app.identity,
      identityIdField: app.identityIdField,
      identityLabelField: app.identityLabelField,
      tokensExpire: app.tokensExpire,
    };
    const overridden = `${FAKE_ISSUER}/custom-token`;
    expect(
      (
        await cradle.oauth.updateApp({
          ...base,
          scopes: app.scopes,
          tokenEndpoint: overridden,
        })
      )._unsafeUnwrap(),
    ).toEqual({ reconnectRequired: 1 });
    const {
      authorizationEndpoint: _authorization,
      tokenEndpoint: _token,
      revocationEndpoint: _revocation,
      userinfoEndpoint: _userinfo,
      ...withoutEndpoints
    } = base;
    expect(
      (
        await cradle.oauth.updateApp({
          ...withoutEndpoints,
          scopes: app.scopes,
          name: "Renamed Provider",
        })
      )._unsafeUnwrap(),
    ).toEqual({ reconnectRequired: 0 });
    expect((await cradle.oauth.listApps(origin))[0]?.tokenEndpoint).toBe(
      overridden,
    );
    (
      await cradle.oauth.updateApp({
        ...base,
        tokenEndpoint: app.tokenEndpoint,
      })
    )._unsafeUnwrap();
    expect(
      (
        await cradle.oauth.updateApp({ ...base, clientSecret: "next-secret" })
      )._unsafeUnwrap(),
    ).toEqual({ reconnectRequired: 0 });
    const listed = await cradle.integrations.list(origin);
    expect(listed[0]?.account?.missingScopes).toEqual(["files.write"]);
    expect(
      (
        await cradle.oauth.updateApp({ ...base, clientId: "other-client" })
      )._unsafeUnwrap(),
    ).toEqual({ reconnectRequired: 1 });
    expect((await account(integrationId))?.reconnectRequiredAt).toBeInstanceOf(
      Date,
    );
    (
      await cradle.oauth.deleteApp(appId, {
        kind: "person",
        id: "user-1",
        name: "Kent",
      })
    )._unsafeUnwrap();
    expect(await cradle.database.select().from(integrationTable)).toEqual([]);
    expect(await cradle.database.select().from(oauthAppTable)).toEqual([]);
  });

  it("keeps two account connections in one scope next to GitHub and runs granted commands", async () => {
    const appId = await createApp({
      identity: "userinfo",
      scopes: "files.read",
      identityIdField: "id",
      identityLabelField: "profile.email",
    });
    await seededAgent(cradle);
    const team = (
      await cradle.scopes.create(
        { name: "OAuth team" },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const agent = (
      await cradle.agents.create({
        name: "Mail agent",
        scopeId: team.id,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const github = (
      await cradle.integrations.create({
        kind: "github",
        authMode: "token",
        credentialValue: "synthetic-github",
      })
    )._unsafeUnwrap();
    (
      await cradle.integrations.grant(
        github.id,
        [{ kind: "scope", id: team.id }],
        "native",
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const one = (await link(appId, team.id, ann))._unsafeUnwrap().integrationId;
    const two = (await link(appId, team.id, bob))._unsafeUnwrap().integrationId;
    expect(
      (
        await cradle.integrations.eligibleConnections(agent, "github", "native")
      ).map((row) => row.id),
    ).toEqual([github.id]);
    expect(await cradle.integrations.kindsFor(agent)).toEqual(
      expect.arrayContaining(["github", "oauth"]),
    );
    const env = cradle.runner.env(agent.id, "/work");
    const seen: Record<string, string>[] = [];
    const sent: (string | number | null | undefined)[] = [];
    let revokeDuringRun = false;
    const hook = cradle.runner.placeholders.hooks(
      env.id,
      pino({ level: "silent" }),
    ).onRequest;
    const send = async (url: string, value: string) => {
      const result = await hook?.(
        new Request(url, { headers: { authorization: `Bearer ${value}` } }),
      );
      if (result instanceof Response) return result.status;
      return result instanceof Request
        ? result.headers.get("authorization")
        : undefined;
    };
    vi.spyOn(env, "exec").mockImplementation(async (_argv, options, ctx) => {
      seen.push(options?.env ?? {});
      const placeholder = options?.env?.["OAUTH_ACCESS_TOKEN"] ?? "";
      sent.push(
        await send("https://files.example.test/v1/me", placeholder),
        await send("https://other.example.test/v1/me", placeholder),
      );
      if (revokeDuringRun) {
        await cradle.database
          .update(integrationGrantTable)
          .set({ level: "native" })
          .where(eq(integrationGrantTable.integrationId, two));
        sent.push(await send("https://files.example.test/v1/me", placeholder));
      }
      options?.onOutput?.(`token ${placeholder}`, ctx, { stream: "stdout" });
      return executed({ exitCode: 0 });
    });
    const run = (connection?: string) =>
      runOAuthCommand(
        cradle,
        agent.id,
        {
          ...(connection === undefined ? {} : { connection }),
          command: "/usr/bin/curl",
          args: ["-s"],
        },
        env,
        BACKGROUND_CONTEXT,
      );
    const [json, note] = (
      (
        await runOAuthCommand(cradle, agent.id, {}, env, BACKGROUND_CONTEXT)
      )._unsafeUnwrap() as string
    ).split("\n");
    expect(note).toMatch(/Use list_connections/);
    const listed = JSON.parse(json ?? "") as {
      id: string;
      commandAccess: boolean;
    }[];
    expect(listed.map((row) => row.id).toSorted()).toEqual(
      [one, two].toSorted(),
    );
    expect(listed.every((row) => !row.commandAccess)).toBe(true);
    expect((await run(one)).isErr()).toBe(true);
    (
      await cradle.integrations.grant(
        one,
        [{ kind: "scope", id: team.id }],
        "command",
        { kind: "person", id: first.id, name: first.name },
      )
    )._unsafeUnwrap();
    expect((await run())._unsafeUnwrapErr()).toMatch(
      /lists no resource origins.*administrator must add them/,
    );
    expect(seen).toHaveLength(0);
    (
      await cradle.oauth.updateApp({
        appId,
        name: "Fake Provider",
        issuerUrl: FAKE_ISSUER,
        clientId: "synthetic-client",
        scopes: "files.read",
        resourceOrigins: "https://files.example.test/path",
        clientAuth: "header",
        pkce: true,
        extraParameters: [{ name: "access_type", value: "offline" }],
        identity: "userinfo",
        identityIdField: "id",
        identityLabelField: "profile.email",
        tokensExpire: true,
      })
    )._unsafeUnwrapErr();
    (
      await cradle.oauth.updateApp({
        appId,
        name: "Fake Provider",
        issuerUrl: FAKE_ISSUER,
        clientId: "synthetic-client",
        scopes: "files.read",
        resourceOrigins: "https://files.example.test",
        clientAuth: "header",
        pkce: true,
        extraParameters: [{ name: "access_type", value: "offline" }],
        identity: "userinfo",
        identityIdField: "id",
        identityLabelField: "profile.email",
        tokensExpire: true,
      })
    )._unsafeUnwrap();
    const wait = new MachineWaitError(
      "no machine slot. Coordinate by message.",
    );
    vi.spyOn(env, "createTempDir").mockResolvedValueOnce(
      runnerError(new FileError("unknown", wait.message, undefined, wait)),
    );
    expect((await run())._unsafeUnwrapErr()).toBe(wait.message);
    const result = (await run())._unsafeUnwrap();
    (
      await cradle.integrations.grant(
        two,
        [{ kind: "scope", id: team.id }],
        "command",
        { kind: "person", id: first.id, name: first.name },
      )
    )._unsafeUnwrap();
    expect((await run())._unsafeUnwrapErr()).toMatch(
      /^Several OAuth account connections are available\./,
    );
    expect(typeof result === "object" && result.stdout).toMatch(
      /^token ORCHESTRATOR_PLACEHOLDER_[0-9a-f]{48}$/,
    );
    revokeDuringRun = true;
    expect((await run(two)).isOk()).toBe(true);
    revokeDuringRun = false;
    expect(sent.slice(-3)).toEqual([
      expect.stringMatching(/^Bearer access-/),
      null,
      403,
    ]);
    expect(seen[0]?.["OAUTH_ACCESS_TOKEN"]).toMatch(
      /^ORCHESTRATOR_PLACEHOLDER_/,
    );
    expect(sent[0]).toMatch(/^Bearer access-/);
    expect(sent[1]).toBeNull();
    expect(
      await send(
        "https://files.example.test/v1/me",
        seen[0]?.["OAUTH_ACCESS_TOKEN"] ?? "",
      ),
    ).toBe(403);
    expect(seen[0]?.["OAUTH_ACCESS_TOKEN"]).not.toBe(
      seen[1]?.["OAUTH_ACCESS_TOKEN"],
    );
    expect(seen[0]?.["PATH"]).toBe(
      "/opt/integrations/bin:/usr/local/bin:/usr/bin:/bin",
    );
    expect(Object.keys(seen[0] ?? {}).toSorted()).toEqual([
      "HOME",
      "OAUTH_ACCESS_TOKEN",
      "PATH",
    ]);
    expect(
      (
        await runOAuthCommand(
          cradle,
          agent.id,
          { connection: one, command: "/tmp/tool" },
          env,
          BACKGROUND_CONTEXT,
        )
      ).isErr(),
    ).toBe(true);
    expect(
      (
        await runOAuthCommand(
          cradle,
          agent.id,
          { connection: one, command: "/usr/bin/../../tmp/tool" },
          env,
          BACKGROUND_CONTEXT,
        )
      ).isErr(),
    ).toBe(true);
    expect(
      (
        await runOAuthCommand(
          cradle,
          agent.id,
          { connection: one, command: "/opt/integrations/bin/gh" },
          env,
          BACKGROUND_CONTEXT,
        )
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await runOAuthCommand(
          cradle,
          agent.id,
          { connection: one, command: "/opt/integrations/gh" },
          env,
          BACKGROUND_CONTEXT,
        )
      ).isErr(),
    ).toBe(true);
  });
});
