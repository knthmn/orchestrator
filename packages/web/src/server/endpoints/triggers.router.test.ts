import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { triggerRunTable } from "@/server/database/trigger.schema";
import { webhookRequestTable } from "@/server/database/webhook.schema";
import { triggersRouter as router } from "@/server/endpoints/triggers.router";
import { scheduleRunKey } from "@/server/services/TriggerService";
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
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId: (await getContainer().cradle.scopes.first()).id,
      })
      .returning();
    if (agent === undefined) throw new Error("No agent");

    const created = await call(
      router.create,
      {
        name: "poll",
        scopeId: agent.scopeId,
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
          scopeId: agent.scopeId,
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
    expect(runs).toEqual({ runs: [], nextCursor: null });
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = [
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ] as const;
    await getContainer()
      .cradle.database.insert(triggerRunTable)
      .values(
        ids.map((id) => ({
          id,
          triggerId: created.id,
          runKey: id,
          status: "failed" as const,
          event: {},
          messages: [],
          log: [],
          error: "boom",
          startedAt: timestamp,
        })),
      );
    const firstRuns = await call(
      router.runs,
      { triggerId: created.id, limit: 2 },
      context(),
    );
    expect(firstRuns.runs.map((run) => run.id)).toEqual([ids[2], ids[1]]);
    expect(firstRuns.nextCursor).toEqual({ startedAt: timestamp, id: ids[1] });
    if (firstRuns.nextCursor === null) throw new Error("No run cursor");
    const lastRuns = await call(
      router.runs,
      { triggerId: created.id, limit: 2, before: firstRuns.nextCursor },
      context(),
    );
    expect(lastRuns.runs.map((run) => run.id)).toEqual([ids[0]]);
    expect(lastRuns.nextCursor).toBeNull();
    expect(
      (await call(router.get, { triggerId: created.id }, context()))
        .lastRunError,
    ).toBe("boom");
    expect(
      (await call(router.list, undefined, context())).triggers[0]?.lastRunError,
    ).toBe("boom");
    await getContainer()
      .cradle.database.insert(webhookRequestTable)
      .values(
        ids.map((id) => ({
          id,
          triggerId: created.id,
          method: "POST",
          query: "",
          headers: [],
          body: Buffer.from("hello"),
          bodySize: 5,
          receivedAt: timestamp,
        })),
      );
    const firstRequests = await call(
      router.webhookRequests,
      { triggerId: created.id, limit: 2 },
      context(),
    );
    expect(firstRequests.requests.map((request) => request.id)).toEqual([
      ids[2],
      ids[1],
    ]);
    expect(firstRequests.nextCursor).toEqual({
      receivedAt: timestamp,
      id: ids[1],
    });
    if (firstRequests.nextCursor === null) throw new Error("No request cursor");
    const lastRequests = await call(
      router.webhookRequests,
      { triggerId: created.id, limit: 2, before: firstRequests.nextCursor },
      context(),
    );
    expect(lastRequests.requests.map((request) => request.id)).toEqual([
      ids[0],
    ]);
    expect(lastRequests.nextCursor).toBeNull();

    await call(router.delete, { triggerId: created.id }, context());
    await expect(
      call(router.get, { triggerId: created.id }, context()),
    ).rejects.toMatchObject({ code: "TRIGGER_NOT_FOUND" });
  });

  it("refuses to pause a done one-off trigger with a conflict", async () => {
    const { database, scopes, triggers } = getContainer().cradle;
    const [agent] = await database
      .insert(agentTable)
      .values({
        id: randomUUID(),
        address: randomUUID().replaceAll("-", "").slice(0, 8),
        name: "Ops",
        role: "",
        instructions: "",
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        deskSessionId: randomUUID(),
        scopeId: (await scopes.first()).id,
      })
      .returning();
    if (agent === undefined) throw new Error("No agent");
    const runAt = new Date(Date.now() + 60_000);
    const created = await call(
      router.create,
      {
        name: "once",
        scopeId: agent.scopeId,
        kind: "schedule",
        webhook: null,
        schedule: { type: "once", runAt: runAt.toISOString() },
        targetIds: [agent.id],
        message: null,
        handler: "function handle() { return { messages: [] }; }",
        allowedHosts: [],
        secretKeys: [],
      },
      context(),
    );
    const trigger = (await triggers.get(created.id))._unsafeUnwrap();
    await triggers.fire(
      trigger,
      {
        type: "schedule",
        time: runAt.toISOString(),
        scheduledFor: runAt.toISOString(),
      },
      scheduleRunKey(runAt),
    );
    await triggers.advance(trigger, runAt, runAt);

    const done = await call(router.get, { triggerId: created.id }, context());
    expect(done.done).toBe(true);
    await expect(
      call(router.pause, { triggerId: created.id }, context()),
    ).rejects.toMatchObject({ code: "TRIGGER_DONE", status: 409 });
  });
});
