import { call } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { integrationsRouter as router } from "@/server/endpoints/integrations.router";
import { useTestDependencies } from "@/server/testUtils";

describe("integrations router", () => {
  const { getContainer } = useTestDependencies();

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

  it("lists kinds, and creates, edits, reveals and deletes integrations", async () => {
    const { cradle } = getContainer();
    const root = await cradle.scopes.root();
    for (const key of ["notion", "notion-hook"]) {
      const secret = (
        await cradle.secrets.create({ key, description: "", agentIds: [] })
      )._unsafeUnwrap();
      await cradle.secrets.setValue(secret.id, `${key}-value`);
    }

    const { kinds } = await call(router.kinds, undefined, context());
    expect(kinds).toContainEqual(
      expect.objectContaining({
        kind: "notion",
        name: "Notion",
        signingSecretDescription: expect.any(String) as unknown,
      }),
    );

    await expect(
      call(
        router.create,
        {
          scopeId: root.id,
          kind: "notion",
          credentialKey: "missing",
          signingSecretKey: null,
        },
        context(),
      ),
    ).rejects.toMatchObject({
      code: "SECRET_NOT_FOUND",
      data: { key: "missing" },
    });
    const { integrationId } = await call(
      router.create,
      {
        scopeId: root.id,
        kind: "notion",
        credentialKey: "notion",
        signingSecretKey: null,
      },
      context(),
    );
    await expect(
      call(
        router.create,
        {
          scopeId: root.id,
          kind: "notion",
          credentialKey: null,
          signingSecretKey: null,
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INTEGRATION_EXISTS" });
    await expect(
      call(router.revealSigningSecret, { integrationId }, context()),
    ).rejects.toMatchObject({ code: "SIGNING_SECRET_NOT_SET" });

    await call(
      router.update,
      { integrationId, signingSecretKey: "notion-hook" },
      context(),
    );
    const [listed] = (await call(router.list, undefined, context()))
      .integrations;
    expect(listed).toMatchObject({
      credential: { key: "notion", valueSet: true },
      signingSecret: { key: "notion-hook", valueSet: true, recorded: false },
    });
    await expect(
      call(router.revealSigningSecret, { integrationId }, context()),
    ).rejects.toMatchObject({ code: "SIGNING_SECRET_NOT_SET" });

    await call(router.delete, { integrationId }, context());
    expect(
      (await call(router.list, undefined, context())).integrations,
    ).toEqual([]);
  });
});
