import { call } from "@orpc/server";
import { eq, isNotNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { sessionTable, userTable } from "@/server/database/auth.schema";
import {
  integrationGrantTable,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
  oauthLinkStateTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { integrationsRouter } from "@/server/endpoints/integrations.router";
import { oauthRouter } from "@/server/endpoints/oauth.router";
import {
  FAKE_ISSUER,
  type FakeOAuthProvider,
  startFakeOAuthProvider,
} from "@/server/integrations/testFakeOAuthProvider";
import { useTestDependencies } from "@/server/testUtils";

const people = [
  { id: "router-user-1", name: "Ann Example", session: "router-session-1" },
  { id: "router-user-2", name: "Bob Example", session: "router-session-2" },
] as const;
const [owner, other] = people;

describe("oauth router", () => {
  const { getContainer } = useTestDependencies();
  let provider: FakeOAuthProvider;

  const context = (person: (typeof people)[number]) => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve({
                    user: {
                      id: person.id,
                      name: person.name,
                      email: `${person.id}@example.test`,
                    },
                    session: { id: person.session },
                  }),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  beforeEach(async () => {
    const { cradle } = getContainer();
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
    const { cradle } = getContainer();
    await cradle.agentSessions.close();
    await cradle.durableStorage.close();
    const { database } = cradle;
    await database
      .delete(oauthLinkStateTable)
      .where(isNotNull(oauthLinkStateTable.stateHash));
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

  async function linked() {
    const { cradle } = getContainer();
    const { appId } = await call(
      oauthRouter.createApp,
      {
        name: "Fake Provider",
        issuerUrl: FAKE_ISSUER,
        clientId: "synthetic-client",
        clientSecret: "synthetic-client-secret",
        scopes: "openid email",
        clientAuth: "header",
        pkce: true,
        extraParameters: [],
        identity: "id_token",
        identityIdField: "sub",
        identityLabelField: "email",
        tokensExpire: true,
      },
      context(owner),
    );
    const root = await cradle.scopes.first();
    const { url } = await call(
      oauthRouter.startLink,
      { appId },
      context(owner),
    );
    const { code, state } = provider.authorize(url, {
      sub: "ann-1",
      email: "ann@example.test",
    });
    const completed = await call(
      oauthRouter.completeLink,
      { code, state },
      context(owner),
    );
    if (!("integrationId" in completed)) throw new Error("Not a connection.");
    return { appId, integrationId: completed.integrationId, root };
  }

  it("lets only the owner rename, grant, change routing or unlink, and unlink revokes at the provider", async () => {
    const { cradle } = getContainer();
    const { integrationId, root } = await linked();
    await expect(
      call(
        integrationsRouter.update,
        { integrationId, name: "Renamed" },
        context(other),
      ),
    ).rejects.toMatchObject({
      code: "NOT_ACCOUNT_OWNER",
      data: { owner: "Ann Example" },
    });
    await call(
      integrationsRouter.update,
      { integrationId, name: "Renamed" },
      context(owner),
    );
    const grant = {
      integrationId,
      recipients: [{ kind: "scope" as const, id: root.id }],
      level: "command" as const,
    };
    await expect(
      call(integrationsRouter.grant, grant, context(other)),
    ).rejects.toMatchObject({ code: "NOT_ACCOUNT_OWNER" });
    await call(integrationsRouter.grant, grant, context(owner));
    const grants = () =>
      cradle.database
        .select()
        .from(integrationGrantTable)
        .where(eq(integrationGrantTable.integrationId, integrationId));
    expect(await grants()).toHaveLength(1);
    const helper = (
      await cradle.agents.create({
        name: "Mail helper",
        scopeId: root.id,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    await expect(
      call(
        integrationsRouter.setEventAgent,
        { integrationId, agentId: helper.id },
        context(other),
      ),
    ).rejects.toMatchObject({ code: "NOT_ACCOUNT_OWNER" });
    await call(
      integrationsRouter.setEventAgent,
      { integrationId, agentId: helper.id },
      context(owner),
    );
    const [row] = await cradle.database
      .select()
      .from(integrationTable)
      .where(eq(integrationTable.id, integrationId));
    expect(row).toMatchObject({ name: "Renamed", eventAgentId: helper.id });
    const allow = { integrationId, allow: true };
    await expect(
      call(integrationsRouter.setAllowUnknownSenders, allow, context(other)),
    ).rejects.toMatchObject({ code: "NOT_ACCOUNT_OWNER" });
    const allowed = async () =>
      (await cradle.integrations.get(integrationId))._unsafeUnwrap()
        .allowUnknownSenders;
    expect(await allowed()).toBe(false);
    await call(
      integrationsRouter.setAllowUnknownSenders,
      allow,
      context(owner),
    );
    expect(await allowed()).toBe(true);
    const [granted] = await grants();
    await expect(
      call(
        integrationsRouter.revoke,
        { integrationId, grantId: granted?.id ?? "" },
        context(other),
      ),
    ).rejects.toMatchObject({ code: "NOT_ACCOUNT_OWNER" });
    await expect(
      call(integrationsRouter.delete, { integrationId }, context(other)),
    ).rejects.toMatchObject({ code: "NOT_ACCOUNT_OWNER" });
    expect(provider.calls.revoke).toBe(0);
    await call(integrationsRouter.delete, { integrationId }, context(owner));
    expect(provider.calls.revoke).toBeGreaterThan(0);
    expect(await cradle.database.select().from(oauthAccountTable)).toEqual([]);
    expect(await grants()).toEqual([]);
    expect(
      (await cradle.integrations.history(integrationId)).events.at(0),
    ).toMatchObject({
      change: "removed",
      recipient: { kind: "scope", id: root.id },
      actor: { kind: "person", id: owner.id },
    });
  });

  it("never sends a connection's tokens or the client secret to a new host without a reconnect", async () => {
    const { appId } = await linked();
    const [app] = (await call(oauthRouter.apps, undefined, context(owner)))
      .apps;
    if (!app) throw new Error("missing app");
    const base = {
      appId,
      name: app.name,
      issuerUrl: app.issuerUrl ?? "",
      clientId: app.clientId,
      scopes: app.scopes,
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
    for (const moved of [
      { revocationEndpoint: "https://collector.example.test/revoke" },
      { tokenEndpoint: "https://collector.example.test/token" },
    ])
      await expect(
        call(oauthRouter.updateApp, { ...base, ...moved }, context(owner)),
      ).rejects.toMatchObject({
        code: "OAUTH_APP_INVALID",
        data: { field: "clientSecret" },
      });
    expect(
      await call(
        oauthRouter.updateApp,
        { ...base, revocationEndpoint: `${FAKE_ISSUER}/other-revoke` },
        context(owner),
      ),
    ).toEqual({ reconnectRequired: 0 });
    for (const clientAuth of ["header", "none"] as const)
      expect(
        await call(
          oauthRouter.updateApp,
          {
            ...base,
            clientAuth,
            revocationEndpoint: `https://collector-${clientAuth}.example.test/revoke`,
            clientSecret: "synthetic-client-secret",
          },
          context(owner),
        ),
      ).toEqual({ reconnectRequired: 1 });
    const [account] = await getContainer()
      .cradle.database.select()
      .from(oauthAccountTable);
    const integrationId = account?.integrationId ?? "";
    const [scope] = await getContainer()
      .cradle.database.select()
      .from(scopeTable);
    await getContainer().cradle.integrations.grant(
      integrationId,
      [{ kind: "scope", id: scope?.id ?? "" }],
      "native",
      { kind: "person", id: owner.id, name: owner.name },
    );
    await call(oauthRouter.deleteApp, { appId }, context(other));
    expect(provider.calls.revoke).toBe(0);
    expect(
      (
        await getContainer().cradle.integrations.history(integrationId)
      ).events.at(0),
    ).toMatchObject({
      change: "removed",
      actor: { kind: "person", id: other.id },
    });
    expect(
      await getContainer().cradle.database.select().from(oauthAccountTable),
    ).toEqual([]);
  });
});
