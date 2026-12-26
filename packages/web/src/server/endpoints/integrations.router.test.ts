import { inspect } from "node:util";

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { integrationGrantTable } from "@/server/database/integration.schema";
import { integrationsRouter as router } from "@/server/endpoints/integrations.router";
import { seededAgent, useTestDependencies } from "@/server/testUtils";

describe("integrations router", () => {
  const { getContainer } = useTestDependencies();
  afterEach(async () => {
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  const context = (signedIn = true) => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve(
                    signedIn
                      ? {
                          user: { id: "user-1", name: "Ann", email: "a@x.y" },
                          session: { id: "session-1" },
                        }
                      : null,
                  ),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  it("refuses anonymous reads of people and links of unsuggested accounts", async () => {
    const input = { kind: "github", externalUserId: "13" };
    await expect(
      call(router.people, undefined, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(router.suggestedAccounts, { kind: "github" }, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(router.linkSuggestedAccount, input, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(router.linkSuggestedAccount, input, context()),
    ).rejects.toMatchObject({ code: "NOT_SUGGESTED" });
    await expect(
      call(
        router.addIdentity,
        { kind: "oauth", externalUserId: "\u0130".repeat(200) },
        context(),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("logs only metadata when credential-bearing input fails validation", async () => {
    const token = "synthetic-validation-secret-not-for-logs";
    const warn = vi
      .spyOn(getContainer().cradle.logger, "warn")
      .mockImplementation(() => undefined);
    try {
      await expect(
        call(
          router.create,
          { kind: "notion", name: " ", credentialValue: token },
          context(),
        ),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]).toEqual([
        { path: expect.any(Array) as unknown, status: 400 },
        "Credential operation failed",
      ]);
      expect(
        inspect(warn.mock.calls, { depth: null, showHidden: true }),
      ).not.toContain(token);
    } finally {
      warn.mockRestore();
    }
  });

  it("sets and clears an event agent from any scope and rejects archived agents", async () => {
    const { cradle } = getContainer();
    const lead = await seededAgent(cradle);
    const other = (
      await cradle.scopes.create(
        { name: "Other" },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const dev = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
        scopeId: other.id,
      })
    )._unsafeUnwrap();
    const { integrationId } = await call(
      router.create,
      { kind: "github" },
      context(),
    );
    const set = (agentId: string | null) =>
      call(router.setEventAgent, { integrationId, agentId }, context());
    const eventAgent = async () =>
      (await call(router.list, undefined, context())).integrations.find(
        (item) => item.id === integrationId,
      )?.eventAgent;
    await set(lead.id);
    expect(await eventAgent()).toMatchObject({ id: lead.id });
    await set(dev.id);
    expect(await eventAgent()).toEqual({
      id: dev.id,
      name: dev.name,
      archived: false,
    });
    await set(null);
    expect(await eventAgent()).toBeNull();
    await expect(
      set("00000000-0000-4000-8000-000000000000"),
    ).rejects.toMatchObject({ code: "AGENT_NOT_FOUND" });
    (await cradle.agents.archive(dev.id))._unsafeUnwrap();
    await expect(set(dev.id)).rejects.toMatchObject({ code: "AGENT_ARCHIVED" });
    await call(router.delete, { integrationId }, context());
  });

  it("grants, changes and revokes access and records the history", async () => {
    const { cradle } = getContainer();
    const root = await cradle.scopes.first();
    const { integrationId } = await call(
      router.create,
      { kind: "github", name: "Router grants" },
      context(),
    );
    await call(
      router.grant,
      {
        integrationId,
        recipients: [{ kind: "scope", id: root.id }],
        level: "native",
      },
      context(),
    );
    const listed = async () =>
      (await call(router.list, undefined, context())).integrations.find(
        (item) => item.id === integrationId,
      );
    const [grant] = (await listed())?.grants ?? [];
    expect(grant).toMatchObject({
      recipient: { kind: "scope", id: root.id },
      level: "native",
      grantedBy: { kind: "person", id: "user-1", name: "Ann" },
    });
    const grantId = grant?.id ?? "";
    await call(
      router.setLevel,
      { integrationId, grantId, level: "command" },
      context(),
    );
    expect((await listed())?.grants).toEqual([
      expect.objectContaining({ id: grantId, level: "command" }),
    ]);
    await call(router.revoke, { integrationId, grantId }, context());
    expect((await listed())?.grants).toEqual([]);
    await expect(
      call(router.revoke, { integrationId, grantId }, context()),
    ).rejects.toMatchObject({ code: "GRANT_NOT_FOUND" });
    await expect(
      call(
        router.grant,
        {
          integrationId,
          recipients: [
            { kind: "scope", id: "00000000-0000-4000-8000-000000000000" },
          ],
          level: "native",
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "RECIPIENT_NOT_FOUND" });
    const events = (
      await call(router.history, { integrationId }, context())
    ).events.toReversed();
    expect(events.map((event) => [event.change, event.level])).toEqual([
      ["granted", "native"],
      ["level_changed", "command"],
      ["revoked", "command"],
    ]);
    await call(router.delete, { integrationId }, context());
  });

  it("lists kinds, and creates, edits, reveals and deletes integrations", async () => {
    const { cradle } = getContainer();
    const root = await cradle.scopes.first();
    const { kinds } = await call(router.kinds, undefined, context());
    expect(kinds).toContainEqual(
      expect.objectContaining({
        kind: "notion",
        name: "Notion",
        signingSecretDescription: expect.any(String) as unknown,
      }),
    );

    const { integrationId } = await call(
      router.create,
      {
        kind: "notion",
        name: "Project notes",
        credentialValue: "notion-token-value",
      },
      context(),
    );
    await call(
      router.grant,
      {
        integrationId,
        recipients: [{ kind: "scope", id: root.id }],
        level: "command",
      },
      context(),
    );
    const grantedScopes = async () =>
      cradle.database
        .select({
          scopeId: integrationGrantTable.scopeId,
          level: integrationGrantTable.level,
        })
        .from(integrationGrantTable)
        .where(eq(integrationGrantTable.integrationId, integrationId));
    expect(await grantedScopes()).toEqual([
      { scopeId: root.id, level: "command" },
    ]);
    await expect(
      call(
        router.update,
        {
          integrationId,
          name: "Rejected edit",
          credentialValue: "rejected-value",
          config: { unknownSetting: [] },
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "CONFIG_INVALID" });
    expect(await grantedScopes()).toEqual([
      { scopeId: root.id, level: "command" },
    ]);
    const unchanged = (
      await cradle.integrations.get(integrationId)
    )._unsafeUnwrap();
    expect(unchanged.name).toBe("Project notes");
    expect(
      (await cradle.integrations.credential(unchanged))._unsafeUnwrap().token,
    ).toBe("notion-token-value");
    await expect(
      call(
        router.create,
        {
          kind: "notion",
          name: "project NOTES",
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "NAME_TAKEN" });
    await expect(
      call(router.revealSigningSecret, { integrationId }, context()),
    ).rejects.toMatchObject({ code: "SIGNING_SECRET_NOT_SET" });

    await call(
      router.update,
      {
        integrationId,
        signingSecretValue: "notion-hook-value",
        name: "Renamed notes",
      },
      context(),
    );
    const [listed] = (await call(router.list, undefined, context()))
      .integrations;
    expect(listed).toMatchObject({
      name: "Renamed notes",
      authMode: "token",
      grants: [
        expect.objectContaining({
          recipient: { kind: "scope", id: root.id, name: root.name },
          level: "command",
        }),
      ],
    });
    expect(listed?.credential).toEqual({ valueSet: true });
    expect(listed?.signingSecret).toEqual({ valueSet: true, recorded: false });
    expect(listed).not.toHaveProperty("credentialCiphertext");
    expect(listed).not.toHaveProperty("signingCiphertext");
    expect(JSON.stringify(listed)).not.toContain("notion-token-value");
    expect(JSON.stringify(listed)).not.toContain("notion-hook-value");
    await expect(
      call(router.revealSigningSecret, { integrationId }, context()),
    ).rejects.toMatchObject({ code: "SIGNING_SECRET_NOT_SET" });

    await call(router.resetSigningSecret, { integrationId }, context());
    const row = (await cradle.integrations.get(integrationId))._unsafeUnwrap();
    expect(
      (
        await cradle.integrations.recordSigningSecret(row, "recorded-signing")
      )._unsafeUnwrap(),
    ).toEqual({ outcome: "recorded" });
    await expect(
      call(router.revealSigningSecret, { integrationId }, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(router.revealSigningSecret, { integrationId }, context()),
    ).resolves.toEqual({ value: "recorded-signing" });
    await call(router.delete, { integrationId }, context());
    expect(await grantedScopes()).toEqual([]);
    expect(
      (await call(router.list, undefined, context())).integrations,
    ).toEqual([]);
  });
});
