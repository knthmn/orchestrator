import { randomUUID } from "node:crypto";
import { inspect } from "node:util";

import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { secretsRouter as router } from "@/server/endpoints/secrets.router";
import { useTestDependencies } from "@/server/testUtils";

describe("secrets router", () => {
  const { getContainer } = useTestDependencies();

  beforeEach(async () => {
    await getContainer()
      .cradle.database.insert(userTable)
      .values({
        id: "user-1",
        name: "Ann",
        email: "a@x.y",
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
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

  it("does not log request inputs when a value write is rejected", async () => {
    const warn = vi
      .spyOn(getContainer().cradle.logger, "warn")
      .mockImplementation(() => undefined);
    const value = "synthetic-secret-invalid-input";
    try {
      await expect(
        call(router.setValue, { secretId: "invalid", value }, context()),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(warn.mock.calls).toEqual([
        [
          { path: expect.any(Array) as unknown, status: 400 },
          "Credential operation failed",
        ],
      ]);
      expect(
        inspect(warn.mock.calls, { depth: null, showHidden: true }),
      ).not.toContain(value);
    } finally {
      warn.mockRestore();
    }
  });

  it("creates without access, grants, revokes, sets and deletes values without returning them", async () => {
    const agentId = randomUUID();
    await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id: agentId,
        address: randomUUID().replaceAll("-", "").slice(0, 8),
        name: "Dev",
        role: "",
        instructions: "",
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId: (await getContainer().cradle.scopes.first()).id,
      });

    const created = await call(
      router.create,
      { key: "github", description: "GitHub token" },
      context(),
    );
    expect(created.grants).toEqual([]);
    const granted = await call(
      router.grant,
      {
        secretId: created.id,
        recipients: [
          { kind: "agent", id: agentId },
          { kind: "agent", id: agentId },
        ],
      },
      context(),
    );
    expect(granted.grants).toMatchObject([
      {
        recipient: { kind: "agent", id: agentId, name: "Dev" },
        grantedBy: { kind: "person", id: "user-1", name: "Ann" },
      },
    ]);
    const set = await call(
      router.setValue,
      { secretId: created.id, value: "ghp_secret" },
      context(),
    );
    const list = await call(router.list, undefined, context());

    expect(set.valueSetAt).toBeInstanceOf(Date);
    expect(list.secrets).toEqual([expect.objectContaining({ key: "github" })]);
    expect(JSON.stringify([set, list])).not.toContain("ghp_secret");

    const grantId = granted.grants[0]?.id ?? "";
    const revoked = await call(
      router.revoke,
      { secretId: created.id, grantId },
      context(),
    );
    expect(revoked.grants).toEqual([]);
    const updated = await call(
      router.update,
      { secretId: created.id, description: "Token" },
      context(),
    );
    expect(updated.description).toBe("Token");
    const history = await call(
      router.history,
      { secretId: created.id },
      context(),
    );
    expect(history.events.toReversed().map((event) => event.change)).toEqual([
      "granted",
      "revoked",
    ]);

    const cleared = await call(
      router.deleteValue,
      { secretId: created.id },
      context(),
    );
    expect(cleared.valueSetAt).toBeNull();
    await call(router.delete, { secretId: created.id }, context());
    expect((await call(router.list, undefined, context())).secrets).toEqual([]);
  });

  it("rejects a taken key and signed-out callers", async () => {
    await call(router.create, { key: "npm", description: "" }, context());

    await expect(
      call(router.create, { key: "npm", description: "" }, context()),
    ).rejects.toMatchObject({ code: "KEY_TAKEN" });
    await expect(
      call(router.list, undefined, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
