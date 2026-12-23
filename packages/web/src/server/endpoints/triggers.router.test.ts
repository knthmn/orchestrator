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

  async function newAgent(name: string) {
    const { database, scopes, modelPools } = getContainer().cradle;
    const [agent] = await database
      .insert(agentTable)
      .values({
        id: randomUUID(),
        address: randomUUID().replaceAll("-", "").slice(0, 8),
        name,
        role: "",
        instructions: "",
        poolId: await modelPools.defaultPoolId(),
        deskSessionId: randomUUID(),
        scopeId: (await scopes.first()).id,
      })
      .returning();
    if (agent === undefined) throw new Error("No agent");
    return agent;
  }

  const handlerTrigger = (name: string, targetId: string) => ({
    name,
    kind: "schedule" as const,
    webhook: null,
    schedule: {
      type: "cron" as const,
      cron: "0 9 * * *",
      timeZone: "UTC",
    },
    targetIds: [targetId],
    message: null,
    handler: "function handle() { return { messages: [{ text: 'saved' }] }; }",
    allowedHosts: [],
    secretKeys: [],
  });

  const webhookTrigger = (name: string, targetId: string) => ({
    ...handlerTrigger(name, targetId),
    kind: "webhook" as const,
    schedule: null,
    webhook: {
      purpose: "",
      maxBodyBytes: 1024,
      maxRequestsPerHour: 60,
      signingSecret: { type: "none" as const },
    },
  });

  it("creates a paused trigger that is not due until it is resumed", async () => {
    const agent = await newAgent("Paused");
    const created = await call(
      router.create,
      { ...handlerTrigger("paused-start", agent.id), paused: true },
      context(),
    );
    expect(created.paused).toBe(true);
    const later = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const due = async () =>
      (await getContainer().cradle.triggers.due(later)).map(
        (trigger) => trigger.id,
      );
    expect(await due()).not.toContain(created.id);
    await call(router.resume, { triggerId: created.id }, context());
    expect(await due()).toContain(created.id);
  });

  it("tests unsaved targets and hosts without saving them", async () => {
    const saved = await newAgent("Saved");
    const draft = await newAgent("Draft");
    const created = await call(
      router.create,
      handlerTrigger("draft-test", saved.id),
      context(),
    );
    const tested = await call(
      router.test,
      {
        triggerId: created.id,
        targetIds: [draft.id],
        allowedHosts: ["api.example.com"],
      },
      context(),
    );
    expect(tested.messages).toEqual([{ to: draft.address, text: "saved" }]);
    await expect(
      call(
        router.test,
        { triggerId: created.id, allowedHosts: ["localhost"] },
        context(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_HOST" });
    expect(
      await call(router.get, { triggerId: created.id }, context()),
    ).toMatchObject({
      targets: [{ agentId: saved.id }],
      allowedHosts: [],
    });
  });

  it("tests only the saved version of an agent trigger", async () => {
    const agent = await newAgent("Owner");
    const created = (
      await getContainer().cradle.triggers.create(
        handlerTrigger("agent-owned", agent.id),
        { type: "agent", agentId: agent.id },
      )
    )._unsafeUnwrap();
    expect(
      (await call(router.test, { triggerId: created.id }, context())).messages,
    ).toEqual([{ to: agent.address, text: "saved" }]);
    for (const change of [
      { handler: "function handle() { return { messages: [] }; }" },
      { targetIds: [agent.id] },
      { allowedHosts: ["api.example.com"] },
    ])
      await expect(
        call(router.test, { triggerId: created.id, ...change }, context()),
      ).rejects.toMatchObject({ code: "OWNED_BY_AGENT" });
  });

  it("pages and filters the history of a schedule", async () => {
    const agent = await newAgent("History");
    const created = await call(
      router.create,
      handlerTrigger("history", agent.id),
      context(),
    );
    const start = Date.parse("2026-01-01T00:00:00Z");
    await getContainer()
      .cradle.database.insert(triggerRunTable)
      .values(
        Array.from({ length: 23 }, (_, index) => ({
          id: randomUUID(),
          triggerId: created.id,
          runKey: `run-${String(index)}`,
          status: index < 2 ? ("failed" as const) : ("delivered" as const),
          event: {},
          messages: [],
          log: [],
          startedAt: new Date(start + index * 1000),
        })),
      );
    const query = { triggerId: created.id };
    const first = await call(router.history, query, context());
    expect(first.total).toBe(23);
    expect(first.entries).toHaveLength(20);
    expect(first.entries[0]?.at).toEqual(new Date(start + 22_000));
    const second = await call(router.history, { ...query, page: 2 }, context());
    expect(second.entries.map((entry) => entry.at.getTime())).toEqual([
      start + 2000,
      start + 1000,
      start,
    ]);
    const failed = await call(
      router.history,
      { ...query, results: ["failed"] },
      context(),
    );
    expect(failed.total).toBe(2);
    expect(failed.entries.map((entry) => entry.run?.status)).toEqual([
      "failed",
      "failed",
    ]);
  });

  it("returns a webhook request with its run, and tests only its own requests", async () => {
    const agent = await newAgent("Hook");
    const hook = await call(
      router.create,
      webhookTrigger("hook-history", agent.id),
      context(),
    );
    const other = await call(
      router.create,
      webhookTrigger("hook-other", agent.id),
      context(),
    );
    const [withRun, withoutRun] = [randomUUID(), randomUUID()];
    const { database } = getContainer().cradle;
    await database.insert(webhookRequestTable).values(
      [withRun, withoutRun].map((id, index) => ({
        id,
        triggerId: hook.id,
        method: "POST",
        query: "",
        headers: [],
        body: Buffer.from("hello"),
        bodySize: 5,
        receivedAt: new Date(Date.parse("2026-01-01T00:00:00Z") - index),
      })),
    );
    await database.insert(triggerRunTable).values({
      id: randomUUID(),
      triggerId: hook.id,
      runKey: `webhook:${withRun}`,
      status: "empty",
      event: {},
      messages: [],
      log: [],
      response: { status: 401, headers: [], body: "" },
    });
    const all = await call(router.history, { triggerId: hook.id }, context());
    expect(all).toMatchObject({
      total: 2,
      entries: [
        {
          id: withRun,
          request: { bodyText: "hello" },
          run: { status: "empty", response: { status: 401 } },
        },
        { id: withoutRun, run: null },
      ],
    });
    const empty = await call(
      router.history,
      { triggerId: hook.id, results: ["empty"] },
      context(),
    );
    expect(empty.entries.map((entry) => entry.id)).toEqual([withRun]);
    expect(empty.total).toBe(1);
    await expect(
      call(router.test, { triggerId: other.id, requestId: withRun }, context()),
    ).rejects.toMatchObject({ code: "REQUEST_NOT_FOUND" });
  });
});
