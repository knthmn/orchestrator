import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { triggersRouter as router } from "@/server/endpoints/triggers.router";
import { useTestDependencies } from "@/server/testUtils";

describe("triggers router", () => {
  const { getContainer } = useTestDependencies();

  const context = () => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve({
                    user: { id: "user-1", name: "Ann", email: "a@x.y" },
                    session: { id: "session-1" },
                  }),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  it("creates, tests, pauses, resumes and deletes triggers", async () => {
    const [agent] = await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id: randomUUID(),
        address: randomUUID().replaceAll("-", "").slice(0, 8),
        name: "Dev",
        role: "",
        instructions: "",
        tier: "medium",
        deskSessionId: randomUUID(),
        scopeId: (await getContainer().cradle.scopes.root()).id,
      })
      .returning();
    if (agent === undefined) throw new Error("No agent");

    const created = await call(
      router.create,
      {
        name: "poll",
        kind: "schedule",
        webhook: null,
        schedule: { type: "cron", cron: "*/5 * * * *", timeZone: "UTC" },
        targetIds: [agent.id],
        message: null,
        handler:
          "function handle(e, t) { return { messages: [{ text: 'hi' }], state: { n: 1 } }; }",
        allowedHosts: ["API.Example.com"],
        secretKeys: [],
      },
      context(),
    );
    expect(created).toMatchObject({
      name: "poll",
      kind: "schedule",
      webhook: null,
      allowedHosts: ["api.example.com"],
      createdBy: { type: "user", userId: "user-1", name: "Ann" },
      targets: [{ address: agent.address, archived: false }],
      paused: false,
    });

    await expect(
      call(
        router.create,
        {
          name: "bad",
          kind: "schedule",
          webhook: null,
          schedule: { type: "cron", cron: "*/5 * * * *", timeZone: "UTC" },
          targetIds: [agent.id],
          message: null,
          handler: "function (",
          allowedHosts: [],
          secretKeys: [],
        },
        context(),
      ),
    ).rejects.toMatchObject({
      code: "INVALID_HANDLER",
      data: { message: expect.stringContaining("SyntaxError") as string },
    });

    const tested = await call(
      router.test,
      { triggerId: created.id },
      context(),
    );
    expect(tested).toMatchObject({
      messages: [{ to: agent.address, text: "hi" }],
      newState: { n: 1 },
      error: null,
    });

    const paused = await call(
      router.pause,
      { triggerId: created.id },
      context(),
    );
    expect(paused.paused).toBe(true);
    const resumed = await call(
      router.resume,
      { triggerId: created.id },
      context(),
    );
    expect(resumed.paused).toBe(false);

    const list = await call(router.list, undefined, context());
    expect(list.triggers.map((trigger) => trigger.name)).toEqual(["poll"]);
    const runs = await call(router.runs, { triggerId: created.id }, context());
    expect(runs.runs).toEqual([]);

    await call(router.delete, { triggerId: created.id }, context());
    await expect(
      call(router.get, { triggerId: created.id }, context()),
    ).rejects.toMatchObject({ code: "TRIGGER_NOT_FOUND" });
  });
});
