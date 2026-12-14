import { inspect } from "node:util";

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import {
  integrationCommandGrantTable,
  integrationReachChangeTable,
} from "@/server/database/integration.schema";
import { integrationsRouter as router } from "@/server/endpoints/integrations.router";
import { useTestDependencies } from "@/server/testUtils";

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

  it("rejects stale grant edits without restoring a revoked scope", async () => {
    const { scopes } = getContainer().cradle;
    const root = await scopes.root();
    const project = (
      await scopes.create({ parentId: root.id, name: "Stale grant project" })
    )._unsafeUnwrap();
    const original = {
      scopeId: root.id,
      kind: "github",
      includeDescendants: true,
      commandGrants: [{ scopeId: project.id, includeDescendants: true }],
    };
    const createPreview = await call(router.previewAccess, original, context());
    const { integrationId } = await call(
      router.create,
      {
        ...original,
        name: "Repository",
        expectedAccessRevision: createPreview.revision,
      },
      context(),
    );
    const proposed = { ...original, integrationId, commandGrants: [] };
    const preview = await call(router.previewAccess, proposed, context());
    expect(preview.commandLostScopeIds).toContain(project.id);
    const stale = await call(
      router.previewAccess,
      { ...original, integrationId },
      context(),
    );
    await call(
      router.update,
      {
        integrationId,
        commandGrants: [],
        includeDescendants: true,
        expectedAccessRevision: preview.revision,
      },
      context(),
    );
    await expect(
      call(
        router.update,
        {
          integrationId,
          commandGrants: original.commandGrants,
          includeDescendants: true,
          expectedAccessRevision: stale.revision,
          name: "Stale edit",
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INTEGRATION_CHANGED" });
    expect(
      (await call(router.list, undefined, context())).integrations.find(
        (row) => row.id === integrationId,
      ),
    ).toMatchObject({ name: "Repository", commandGrants: [] });
    await call(router.delete, { integrationId }, context());
  });

  it("rejects an access editor's old preview when another editor changes authentication mode", async () => {
    const root = await getContainer().cradle.scopes.root();
    const target = { scopeId: root.id, kind: "github" };
    const { integrationId } = await call(
      router.create,
      { ...target, authMode: "github_app" },
      context(),
    );
    const expectedAccess = {
      authMode: "github_app" as const,
      includeDescendants: false,
      commandGrants: [],
    };
    const changes = {
      integrationId,
      includeDescendants: true,
      commandGrants: [{ scopeId: root.id, includeDescendants: true }],
    };
    const proposal = { ...target, ...changes, expectedAccess };
    const reviewed = await call(router.previewAccess, proposal, context());
    const switching = {
      integrationId,
      authMode: "token" as const,
      credentialValue: "synthetic-mode-change",
    };
    const save = { ...changes, expectedAccessRevision: reviewed.revision };
    await expect(
      call(router.update, { ...save, ...switching }, context()),
    ).rejects.toMatchObject({ code: "INTEGRATION_CHANGED" });
    await call(router.update, switching, context());
    await expect(
      call(router.previewAccess, proposal, context()),
    ).rejects.toMatchObject({ code: "INTEGRATION_CHANGED" });
    await expect(call(router.update, save, context())).rejects.toMatchObject({
      code: "INTEGRATION_CHANGED",
    });
    const current = (
      await call(router.list, undefined, context())
    ).integrations.find((row) => row.id === integrationId);
    expect(current).toMatchObject({
      authMode: "token",
      includeDescendants: false,
      commandGrants: [],
    });
    const refreshed = await call(
      router.previewAccess,
      {
        ...proposal,
        expectedAccess: { ...proposal.expectedAccess, authMode: "token" },
      },
      context(),
    );
    expect(refreshed.revision).not.toBe(reviewed.revision);
    await call(
      router.update,
      { ...save, expectedAccessRevision: refreshed.revision },
      context(),
    );
    await call(router.delete, { integrationId }, context());
  });

  it("previews displaced ancestor identities, checks changes to their grants and records only access metadata", async () => {
    const { cradle } = getContainer();
    const root = await cradle.scopes.root();
    const product = (
      await cradle.scopes.create({ parentId: root.id, name: "Product access" })
    )._unsafeUnwrap();
    const build = (
      await cradle.scopes.create({ parentId: product.id, name: "Build access" })
    )._unsafeUnwrap();
    const docs = (
      await cradle.scopes.create({ parentId: build.id, name: "Docs access" })
    )._unsafeUnwrap();
    const writer = (
      await cradle.agents.create({
        scopeId: docs.id,
        name: "Writer",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const shared = {
      scopeId: product.id,
      kind: "github",
      includeDescendants: true,
      commandGrants: [{ scopeId: build.id, includeDescendants: true }],
    };
    const first = await call(router.previewAccess, shared, context());
    const parent = await call(
      router.create,
      {
        ...shared,
        name: "Product repositories",
        expectedAccessRevision: first.revision,
      },
      context(),
    );
    const local = {
      scopeId: build.id,
      kind: "github",
      includeDescendants: false,
      commandGrants: [],
    };
    const preview = await call(router.previewAccess, local, context());
    expect(preview.displacedAccess).toContainEqual({
      scopeId: docs.id,
      agentId: writer.id,
      agentName: writer.name,
      previous: {
        id: parent.integrationId,
        name: "Product repositories",
        command: true,
      },
      replacement: null,
    });
    expect(preview.displacedAccess).toContainEqual({
      scopeId: build.id,
      agentId: null,
      agentName: null,
      previous: {
        id: parent.integrationId,
        name: "Product repositories",
        command: true,
      },
      replacement: { name: "github", command: false },
    });
    const revoke = await call(
      router.previewAccess,
      { ...shared, ...parent, commandGrants: [] },
      context(),
    );
    await call(
      router.update,
      {
        ...parent,
        includeDescendants: true,
        commandGrants: [],
        expectedAccessRevision: revoke.revision,
      },
      context(),
    );
    await expect(
      call(
        router.previewAccess,
        {
          ...shared,
          ...parent,
          expectedAccess: {
            authMode: "token",
            includeDescendants: true,
            commandGrants: shared.commandGrants,
          },
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INTEGRATION_CHANGED" });
    await expect(
      call(
        router.create,
        { ...local, expectedAccessRevision: preview.revision },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INTEGRATION_CHANGED" });
    await expect(call(router.create, local, context())).rejects.toMatchObject({
      code: "INTEGRATION_CHANGED",
    });
    const refreshed = await call(router.previewAccess, local, context());
    const child = await call(
      router.create,
      { ...local, expectedAccessRevision: refreshed.revision },
      context(),
    );
    expect(await cradle.integrations.resolve(writer, "github")).toBeUndefined();
    const rows = await cradle.database
      .select()
      .from(integrationReachChangeTable)
      .where(
        eq(integrationReachChangeTable.integrationId, parent.integrationId),
      );
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual(
      expect.objectContaining({
        actorId: "user-1",
        actorName: "Ann",
        changedAt: expect.any(Date) as unknown,
        includeDescendants: true,
        commandGrants: [],
      }),
    );
    await call(router.delete, child, context());
    await call(router.delete, parent, context());
  });

  it("lists kinds, and creates, edits, reveals and deletes integrations", async () => {
    const { cradle } = getContainer();
    const root = await cradle.scopes.root();
    const project = (
      await cradle.scopes.create({ parentId: root.id, name: "Project notes" })
    )._unsafeUnwrap();
    const { kinds } = await call(router.kinds, undefined, context());
    expect(kinds).toContainEqual(
      expect.objectContaining({
        kind: "notion",
        name: "Notion",
        signingSecretDescription: expect.any(String) as unknown,
      }),
    );

    const commandGrants = [{ scopeId: project.id, includeDescendants: false }];
    const preview = await call(
      router.previewAccess,
      {
        scopeId: root.id,
        kind: "notion",
        commandGrants,
        includeDescendants: false,
      },
      context(),
    );
    const { integrationId } = await call(
      router.create,
      {
        scopeId: root.id,
        kind: "notion",
        name: "Project notes",
        commandGrants,
        includeDescendants: false,
        expectedAccessRevision: preview.revision,
        credentialValue: "notion-token-value",
      },
      context(),
    );
    const grantedScopes = async () =>
      cradle.database
        .select({ scopeId: integrationCommandGrantTable.scopeId })
        .from(integrationCommandGrantTable)
        .where(eq(integrationCommandGrantTable.integrationId, integrationId));
    expect(await grantedScopes()).toEqual([{ scopeId: project.id }]);
    await expect(
      call(
        router.update,
        {
          integrationId,
          name: "Rejected edit",
          credentialValue: "rejected-value",
          expectedAccessRevision: preview.revision,
          includeDescendants: false,
          commandGrants: [
            {
              scopeId: "00000000-0000-4000-8000-000000000000",
              includeDescendants: false,
            },
          ],
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "CONFIG_INVALID" });
    expect(await grantedScopes()).toEqual([{ scopeId: project.id }]);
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

    const updatedGrants = [{ scopeId: root.id, includeDescendants: false }];
    const change = await call(
      router.previewAccess,
      {
        scopeId: root.id,
        kind: "notion",
        integrationId,
        includeDescendants: false,
        commandGrants: updatedGrants,
      },
      context(),
    );
    await call(
      router.update,
      {
        integrationId,
        signingSecretValue: "notion-hook-value",
        name: "Renamed notes",
        expectedAccessRevision: change.revision,
        includeDescendants: false,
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
    expect(await grantedScopes()).toEqual([{ scopeId: root.id }]);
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
