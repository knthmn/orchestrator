import { inspect } from "node:util";

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { integrationCommandGrantTable } from "@/server/database/integration.schema";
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

  it("refuses anonymous recent-account reads and nonexistent integration targets", async () => {
    const input = { integrationId: "00000000-0000-4000-8000-000000000000" };
    await expect(
      call(router.recentAccounts, input, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(router.recentAccounts, input, context()),
    ).rejects.toMatchObject({ code: "INTEGRATION_NOT_FOUND" });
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
          { scopeId: "not-a-scope-id", kind: "notion", credentialValue: token },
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

  it("sets and clears a local fallback and rejects foreign or archived agents", async () => {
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
      { scopeId: other.id, kind: "github" },
      context(),
    );
    const set = (agentId: string | null) =>
      call(router.setFallbackAgent, { integrationId, agentId }, context());
    const fallback = async () =>
      (await call(router.list, undefined, context())).integrations.find(
        (item) => item.id === integrationId,
      )?.fallbackAgent;
    await expect(set(lead.id)).rejects.toMatchObject({
      code: "AGENT_OUTSIDE_SCOPE",
    });
    await set(dev.id);
    expect(await fallback()).toEqual({
      id: dev.id,
      name: dev.name,
      archived: false,
    });
    await set(null);
    expect(await fallback()).toBeNull();
    (await cradle.agents.archive(dev.id))._unsafeUnwrap();
    await expect(set(dev.id)).rejects.toMatchObject({ code: "AGENT_ARCHIVED" });
    await call(router.delete, { integrationId }, context());
  });

  it("lists kinds, and creates, edits, reveals and deletes integrations", async () => {
    const { cradle } = getContainer();
    const root = await cradle.scopes.first();
    const project = (
      await cradle.scopes.create(
        { name: "Project notes" },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const { kinds } = await call(router.kinds, undefined, context());
    expect(kinds).toContainEqual(
      expect.objectContaining({
        kind: "notion",
        name: "Notion",
        signingSecretDescription: expect.any(String) as unknown,
      }),
    );

    const commandGrants = [{ scopeId: root.id }];
    const { integrationId } = await call(
      router.create,
      {
        scopeId: root.id,
        kind: "notion",
        name: "Project notes",
        commandGrants,
        credentialValue: "notion-token-value",
      },
      context(),
    );
    const grantedScopes = async () =>
      cradle.database
        .select({ scopeId: integrationCommandGrantTable.scopeId })
        .from(integrationCommandGrantTable)
        .where(eq(integrationCommandGrantTable.integrationId, integrationId));
    expect(await grantedScopes()).toEqual([{ scopeId: root.id }]);
    await expect(
      call(
        router.update,
        {
          integrationId,
          name: "Rejected edit",
          credentialValue: "rejected-value",
          commandGrants: [
            {
              scopeId: project.id,
            },
          ],
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "CONFIG_INVALID" });
    expect(await grantedScopes()).toEqual([{ scopeId: root.id }]);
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
          scopeId: root.id,
          kind: "notion",
          name: "Another connection",
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INTEGRATION_EXISTS" });
    await expect(
      call(router.revealSigningSecret, { integrationId }, context()),
    ).rejects.toMatchObject({ code: "SIGNING_SECRET_NOT_SET" });

    const updatedGrants: { scopeId: string }[] = [];
    await call(
      router.update,
      {
        integrationId,
        signingSecretValue: "notion-hook-value",
        name: "Renamed notes",
        commandGrants: updatedGrants,
      },
      context(),
    );
    const [listed] = (await call(router.list, undefined, context()))
      .integrations;
    expect(listed).toMatchObject({
      name: "Renamed notes",
      authMode: "token",
      commandGrants: updatedGrants,
    });
    expect(await grantedScopes()).toEqual([]);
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
