import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { DeskQueuedMessage } from "@/definitions/desk.defn";
import type { SigningSecretChoice } from "@/definitions/trigger.defn";
import { agentTable } from "@/server/database/agent.schema";
import { triggerRunTable } from "@/server/database/trigger.schema";
import type { DeskMessage, DeskService } from "@/server/services/DeskService";
import { TriggerScheduler } from "@/server/services/TriggerScheduler";
import {
  isDone,
  toTriggerDto,
  toTriggerRunDto,
  type TriggerInput,
  TriggerService,
} from "@/server/services/TriggerService";
import { useTestDependencies } from "@/server/testUtils";

const user = { type: "user", userId: "u1", name: "Ann" } as const;

type Sent = { agentId: string } & DeskMessage;

function fakeDesks() {
  const sent: Sent[] = [];
  const seen = new Set<string>();
  const queues = new Map<string, DeskQueuedMessage[]>();
  const desks = {
    send: vi.fn((agentId: string, message: DeskMessage) => {
      if (!seen.has(message.requestId)) {
        seen.add(message.requestId);
        sent.push({ agentId, ...message });
      }
      return Promise.resolve(ok({ submissionId: sent.length }));
    }),
    queued: vi.fn((agentId: string) =>
      Promise.resolve(ok(queues.get(agentId) ?? [])),
    ),
  };
  return {
    desks: desks as unknown as DeskService,
    send: desks.send,
    sent,
    queues,
  };
}

describe("TriggerService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  let fake: ReturnType<typeof fakeDesks>;
  let scopeId: string;
  beforeEach(async () => {
    await nukeAppState();
    scopeId = (await getContainer().cradle.scopes.first()).id;
    fake = fakeDesks();
  });

  function service() {
    const { database, secrets, logger } = getContainer().cradle;
    return new TriggerService({
      database,
      secrets,
      logger,
      desks: fake.desks,
      integrations: getContainer().cradle.integrations,
      integrationKinds: [],
    });
  }

  const kent = { kind: "person", id: "user-1", name: "Kent" } as const;

  async function grantToScope(secretId: string, scopeId: string) {
    (
      await getContainer().cradle.secrets.grant(
        secretId,
        [{ kind: "scope", id: scopeId }],
        kent,
      )
    )._unsafeUnwrap();
  }

  function scheduler(triggers: TriggerService) {
    return new TriggerScheduler({
      triggers,
      webhooks: { recover: () => Promise.resolve() } as never,
      logger: getContainer().cradle.logger,
    });
  }

  async function newScope(name: string) {
    const { scopes } = getContainer().cradle;
    return (
      await scopes.create(
        { name },
        { kind: "person", id: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
  }

  async function newAgent(name: string, archived = false, scopeId?: string) {
    const [row] = await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id: randomUUID(),
        address: randomUUID().replaceAll("-", "").slice(0, 8),
        name,
        role: "",
        instructions: "",
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId: scopeId ?? (await getContainer().cradle.scopes.first()).id,
        archivedAt: archived ? new Date() : null,
      })
      .returning();
    if (row === undefined) throw new Error("No agent");
    return row;
  }

  function input(overrides: Partial<TriggerInput>): TriggerInput {
    return {
      name: "daily",
      kind: "schedule",
      webhook: null,
      schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
      targetIds: [],
      message: "Check CI",
      handler: null,
      allowedHosts: [],
      secretKeys: [],
      ...overrides,
    };
  }

  const at = (iso: string) => new Date(iso);

  it("loads the latest run error for all triggers and redacts its DTO", async () => {
    const triggers = service();
    const dev = await newAgent("dev");
    const first = (
      await triggers.create(input({ targetIds: [dev.id] }), user)
    )._unsafeUnwrap();
    const second = (
      await triggers.create(
        input({ name: "second", targetIds: [dev.id] }),
        user,
      )
    )._unsafeUnwrap();
    expect(first.lastRunError).toBeNull();
    await getContainer()
      .cradle.database.insert(triggerRunTable)
      .values([
        {
          id: "00000000-0000-4000-8000-000000000001",
          triggerId: first.id,
          runKey: "old",
          status: "failed",
          event: {},
          messages: [],
          log: [],
          error: "old",
          startedAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          triggerId: first.id,
          runKey: "new",
          status: "failed",
          event: {},
          messages: [],
          log: [],
          error: "private failure",
          startedAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          id: randomUUID(),
          triggerId: second.id,
          runKey: "success",
          status: "empty",
          event: {},
          messages: [],
          log: [],
          startedAt: new Date("2026-01-02T00:00:00Z"),
        },
      ]);
    await getContainer()
      .cradle.database.insert(triggerRunTable)
      .values(
        (["skipped", "pending"] as const).map((status, index) => ({
          id: randomUUID(),
          triggerId: first.id,
          runKey: status,
          status,
          event: {},
          messages: [],
          log: [],
          startedAt: new Date(`2026-01-02T0${String(index)}:00:00Z`),
        })),
      );
    const listed = await triggers.list();
    const failed = listed.find((trigger) => trigger.id === first.id);
    if (failed === undefined) throw new Error("No failed trigger");
    expect(failed.lastRunError).toBe("private failure");
    expect(
      listed.find((trigger) => trigger.id === second.id)?.lastRunError,
    ).toBeNull();
    expect(
      toTriggerDto(
        failed,
        (text) => text.replace("private", "[redacted]"),
        "https://app.test",
      ).lastRunError,
    ).toBe("[redacted] failure");
    await getContainer()
      .cradle.database.insert(triggerRunTable)
      .values({
        id: randomUUID(),
        triggerId: first.id,
        runKey: "success",
        status: "empty",
        event: {},
        messages: [],
        log: [],
        startedAt: new Date("2026-01-03T00:00:00Z"),
      });
    expect(
      (await triggers.get(first.id))._unsafeUnwrap().lastRunError,
    ).toBeNull();
  });

  it("pages runs before a timestamp and ID without crossing triggers", async () => {
    const triggers = service();
    const dev = await newAgent("dev");
    const first = (
      await triggers.create(input({ targetIds: [dev.id] }), user)
    )._unsafeUnwrap();
    const second = (
      await triggers.create(
        input({ name: "second", targetIds: [dev.id] }),
        user,
      )
    )._unsafeUnwrap();
    const startedAt = new Date("2026-01-02T00:00:00Z");
    const ids = [
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000003",
    ] as const;
    await getContainer()
      .cradle.database.insert(triggerRunTable)
      .values([
        ...ids.map((id) => ({
          id,
          triggerId: first.id,
          runKey: id,
          status: "empty" as const,
          event: {},
          messages: [],
          log: [],
          startedAt: sql`timestamp '2026-01-02 00:00:00.000123'`,
        })),
        {
          id: randomUUID(),
          triggerId: first.id,
          runKey: "older",
          status: "empty",
          event: {},
          messages: [],
          log: [],
          startedAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          id: randomUUID(),
          triggerId: second.id,
          runKey: "other",
          status: "empty",
          event: {},
          messages: [],
          log: [],
          startedAt,
        },
      ]);
    const page = await triggers.runs(first.id, 2);
    expect(page.map((run) => run.id)).toEqual([ids[2], ids[1]]);
    const next = await triggers.runs(first.id, 2, { startedAt, id: ids[1] });
    expect(next.map((run) => run.runKey)).toEqual([ids[0], "older"]);
    const last = next.at(-1);
    if (last === undefined) throw new Error("No last row");
    expect(
      await triggers.runs(first.id, 2, {
        startedAt: last.startedAt,
        id: last.id,
      }),
    ).toEqual([]);
  });

  describe("rules", () => {
    it("validates the trigger", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const now = at("2026-01-01T00:00:00Z");
      const create = (overrides: Partial<TriggerInput>) =>
        triggers.create(input({ targetIds: [dev.id], ...overrides }), user, {
          now,
        });
      expect(
        (await create({ handler: "function handle() {}" }))._unsafeUnwrapErr(),
      ).toEqual({ type: "MESSAGE_OR_HANDLER" });
      expect(
        (await create({ message: null, handler: "nope(" }))._unsafeUnwrapErr()
          .type,
      ).toBe("INVALID_HANDLER");
      expect(
        (
          await create({
            schedule: { type: "cron", cron: "* * * * * *", timeZone: "UTC" },
          })
        )._unsafeUnwrapErr().type,
      ).toBe("INVALID_SCHEDULE");
      expect(
        (
          await create({
            schedule: {
              type: "cron",
              cron: "0 9 * * *",
              timeZone: "Mars/Base",
            },
          })
        )._unsafeUnwrapErr().type,
      ).toBe("INVALID_TIME_ZONE");
      expect(
        (
          await create({
            schedule: { type: "once", runAt: "2025-01-01T00:00:00.000Z" },
          })
        )._unsafeUnwrapErr().type,
      ).toBe("RUN_AT_IN_PAST");
      expect(
        (await create({ targetIds: [randomUUID()] }))._unsafeUnwrapErr().type,
      ).toBe("AGENT_NOT_FOUND");
      expect(
        (
          await create({
            message: null,
            handler: "function handle() { return { messages: [] }; }",
            secretKeys: ["missing"],
          })
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "SECRET_NOT_FOUND", data: { key: "missing" } });
      const created = (await create({}))._unsafeUnwrap();
      expect(created.nextRunAt).toEqual(at("2026-01-01T09:00:00Z"));
      expect((await create({}))._unsafeUnwrapErr().type).toBe("NAME_TAKEN");
    });

    it("computes the next run in the schedule's time zone", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            schedule: {
              type: "cron",
              cron: "0 9 * * *",
              timeZone: "Australia/Sydney",
            },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(created.nextRunAt).toEqual(at("2026-01-01T22:00:00Z"));
    });
  });

  describe("runs", () => {
    it("delivers the fixed message with the trigger sender, and keeps a one-off trigger as done", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            name: "remind",
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          { type: "agent", agentId: dev.id },
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(isDone(created)).toBe(false);

      await scheduler(triggers).tick(at("2026-01-01T09:59:00Z"));
      expect(fake.sent).toEqual([]);

      await scheduler(triggers).tick(at("2026-01-01T10:00:01Z"));
      expect(fake.sent).toEqual([
        expect.objectContaining({
          agentId: dev.id,
          content: "Check CI",
          from: { type: "trigger", triggerId: created.id, name: "remind" },
        }),
      ]);
      expect(fake.sent[0]?.delivery).toBeUndefined();
      const after = (await triggers.get(created.id))._unsafeUnwrap();
      expect(after.nextRunAt).toBeNull();
      expect(isDone(after)).toBe(true);
      expect(toTriggerDto(after, (text) => text, "https://app.test").done).toBe(
        true,
      );
      expect((await triggers.list()).map((item) => item.id)).toContain(
        created.id,
      );
      expect(await triggers.runs(created.id, 5)).toHaveLength(1);
    });

    it("schedules a done one-off trigger again with a new time", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            name: "remind",
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          { type: "agent", agentId: dev.id },
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T10:00:01Z"));
      expect(fake.sent).toHaveLength(1);

      const renamed = (
        await triggers.update(
          created.id,
          { message: "Check CI again" },
          { now: at("2026-01-01T11:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(isDone(renamed)).toBe(true);
      expect(
        (
          await triggers.update(
            created.id,
            { schedule: { type: "once", runAt: "2026-01-01T10:30:00.000Z" } },
            { now: at("2026-01-01T11:00:00Z") },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("RUN_AT_IN_PAST");

      const again = (
        await triggers.update(
          created.id,
          { schedule: { type: "once", runAt: "2026-01-01T12:00:00.000Z" } },
          { now: at("2026-01-01T11:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(again.nextRunAt).toEqual(at("2026-01-01T12:00:00Z"));
      expect(isDone(again)).toBe(false);

      await scheduler(triggers).tick(at("2026-01-01T11:59:00Z"));
      expect(fake.sent).toHaveLength(1);
      await scheduler(triggers).tick(at("2026-01-01T12:00:05Z"));
      expect(fake.sent).toHaveLength(2);
      expect(fake.sent.at(-1)?.content).toContain("Check CI again");
      expect(isDone((await triggers.get(created.id))._unsafeUnwrap())).toBe(
        true,
      );
    });

    it("never runs a done one-off trigger again on its own, also not on resume or in a new process", async () => {
      const dev = await newAgent("dev");
      const first = service();
      const created = (
        await first.create(
          input({
            name: "remind",
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          { type: "agent", agentId: dev.id },
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(first).tick(at("2026-01-01T10:00:01Z"));
      expect(fake.sent).toHaveLength(1);

      const resumed = (
        await first.resume(created.id, at("2026-01-01T11:00:00Z"))
      )._unsafeUnwrap();
      expect(resumed.nextRunAt).toBeNull();
      expect(isDone(resumed)).toBe(true);

      const second = service();
      await scheduler(second).tick(at("2026-01-02T00:00:00Z"));
      await scheduler(second).tick(at("2026-02-01T00:00:00Z"));
      expect(fake.sent).toHaveLength(1);
      expect(
        (
          await second.create(
            input({ name: "remind", targetIds: [dev.id] }),
            user,
            { now: at("2026-01-03T00:00:00Z") },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("NAME_TAKEN");
    });

    it("soft-deletes a trigger, keeps its runs and frees its name", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(input({ targetIds: [dev.id] }), user, {
          now: at("2026-01-01T00:00:00Z"),
        })
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      (await triggers.delete(created.id))._unsafeUnwrap();
      expect((await triggers.get(created.id)).isErr()).toBe(true);
      expect(await triggers.list()).toEqual([]);
      expect(await triggers.runs(created.id, 5)).toHaveLength(1);
      await scheduler(triggers).tick(at("2026-01-02T09:00:10Z"));
      expect(fake.sent).toHaveLength(1);
      expect((await triggers.delete(created.id)).isErr()).toBe(true);
      const again = await triggers.create(
        input({ targetIds: [dev.id] }),
        user,
        { now: at("2026-01-03T00:00:00Z") },
      );
      expect(again.isOk()).toBe(true);
    });

    it("gives missed cron runs once, and ticks the same run once", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            schedule: { type: "cron", cron: "0 * * * *", timeZone: "UTC" },
          }),
          user,
          { now: at("2026-01-01T00:30:00Z") },
        )
      )._unsafeUnwrap();
      const later = at("2026-01-01T03:10:00Z");
      await scheduler(triggers).tick(later);
      await scheduler(triggers).tick(later);
      expect(fake.sent).toHaveLength(1);
      const after = (await triggers.get(created.id))._unsafeUnwrap();
      expect(after.nextRunAt).toEqual(at("2026-01-01T04:00:00Z"));
      expect(after.lastRunStatus).toBe("delivered");
    });

    it("fires a due run once after a restart, in a new process", async () => {
      const dev = await newAgent("dev");
      const first = service();
      (
        await first.create(
          input({
            targetIds: [dev.id],
            schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      const second = service();
      await Promise.all([
        scheduler(second).tick(at("2026-01-03T12:00:00Z")),
        scheduler(service()).tick(at("2026-01-03T12:00:00Z")),
      ]);
      expect(fake.sent).toHaveLength(1);
    });

    it("delivers a pending run again with the same request IDs", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const ops = await newAgent("ops");
      const created = (
        await triggers.create(input({ targetIds: [dev.id, ops.id] }), user, {
          now: at("2026-01-01T00:00:00Z"),
        })
      )._unsafeUnwrap();
      const deliver = fake.send.getMockImplementation();
      fake.send
        .mockImplementationOnce(
          deliver ?? (() => Promise.resolve(ok({ submissionId: 0 }))),
        )
        .mockResolvedValueOnce(err({ type: "SESSION_LOCKED" }) as never);
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      const firstIds = fake.send.mock.calls.map(
        ([, message]) => message.requestId,
      );
      const [pending] = await triggers.runs(created.id, 5);
      expect(pending?.status).toBe("pending");
      await scheduler(triggers).tick(at("2026-01-01T09:00:20Z"));
      const secondIds = fake.send.mock.calls
        .slice(firstIds.length)
        .map(([, message]) => message.requestId);
      expect(secondIds).toEqual(firstIds);
      expect(fake.sent.map((item) => item.agentId).sort()).toEqual(
        [dev.id, ops.id].sort(),
      );
      const [done] = await triggers.runs(created.id, 5);
      expect(done?.status).toBe("delivered");
    });

    it("keeps a new time set while a one-off run waits for delivery", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      fake.send.mockResolvedValueOnce(err({ type: "SESSION_LOCKED" }) as never);
      await scheduler(triggers).tick(at("2026-01-01T10:00:05Z"));
      const [pending] = await triggers.runs(created.id, 5);
      expect(pending?.status).toBe("pending");

      (
        await triggers.update(
          created.id,
          { schedule: { type: "once", runAt: "2026-01-01T12:00:00.000Z" } },
          { now: at("2026-01-01T10:01:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T10:01:10Z"));
      expect(fake.sent).toHaveLength(1);
      const after = (await triggers.get(created.id))._unsafeUnwrap();
      expect(after.nextRunAt).toEqual(at("2026-01-01T12:00:00Z"));
      expect(isDone(after)).toBe(false);

      await scheduler(triggers).tick(at("2026-01-01T12:00:05Z"));
      expect(fake.sent).toHaveLength(2);
      expect(isDone((await triggers.get(created.id))._unsafeUnwrap())).toBe(
        true,
      );
    });

    it("refuses a past time while a one-off run waits, and follows a switch to cron", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      fake.send.mockResolvedValueOnce(err({ type: "SESSION_LOCKED" }) as never);
      await scheduler(triggers).tick(at("2026-01-01T10:00:05Z"));
      expect((await triggers.runs(created.id, 5))[0]?.status).toBe("pending");

      expect(
        (
          await triggers.update(
            created.id,
            { schedule: { type: "once", runAt: "2026-01-01T10:03:00.000Z" } },
            { now: at("2026-01-01T10:05:00Z") },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("RUN_AT_IN_PAST");

      (
        await triggers.update(
          created.id,
          { schedule: { type: "cron", cron: "0 * * * *", timeZone: "UTC" } },
          { now: at("2026-01-01T10:05:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T10:05:10Z"));
      const after = (await triggers.get(created.id))._unsafeUnwrap();
      expect(after.nextRunAt).toEqual(at("2026-01-01T11:00:00Z"));
      expect(isDone(after)).toBe(false);
    });

    it("keeps a run that waits for delivery when the trigger is resumed", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(input({ targetIds: [dev.id] }), user, {
          now: at("2026-01-01T00:00:00Z"),
        })
      )._unsafeUnwrap();
      fake.send.mockResolvedValueOnce(err({ type: "SESSION_LOCKED" }) as never);
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      await triggers.pause(created.id);
      const resumed = (
        await triggers.resume(created.id, at("2026-01-01T12:00:00Z"))
      )._unsafeUnwrap();
      expect(resumed.nextRunAt).toEqual(at("2026-01-01T09:00:00Z"));
      await scheduler(triggers).tick(at("2026-01-01T12:00:05Z"));
      const [run] = await triggers.runs(created.id, 1);
      expect(run?.status).toBe("delivered");
    });

    it("finds the nearest run as the stored time", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      (
        await triggers.create(
          input({
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-06-01T10:00:00.000Z" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(await triggers.nearestRun()).toEqual(at("2026-06-01T10:00:00Z"));
    });

    it("delivers a one-off trigger even when its last message still waits", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      fake.queues.set(dev.id, [
        {
          submissionId: 1,
          text: "waiting",
          delivery: "steer",
          data: {
            from: { type: "trigger", triggerId: created.id, name: "daily" },
            sentAt: new Date().toISOString(),
          },
        },
      ]);
      await scheduler(triggers).tick(at("2026-01-01T10:00:10Z"));
      expect(fake.sent).toHaveLength(1);
    });

    it("runs a failed one-off trigger again after it is resumed", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler: "function handle() { throw new Error('first'); }",
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T10:00:10Z"));
      expect(
        (await triggers.get(created.id))._unsafeUnwrap().nextRunAt,
      ).toBeNull();
      (
        await triggers.update(created.id, {
          handler:
            "function handle() { return { messages: [{ text: 'fixed' }] }; }",
        })
      )._unsafeUnwrap();
      (
        await triggers.resume(created.id, at("2026-01-01T11:00:00Z"))
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T11:00:05Z"));
      expect(fake.sent.at(-1)?.content).toContain("fixed");
    });

    it("keeps a past one-off schedule on unrelated edits, and switches between message and handler", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      const handlerTrigger = (
        await triggers.update(
          created.id,
          {
            schedule: created.schedule,
            handler: "function handle() { return { messages: [] }; }",
          },
          { now: at("2026-01-02T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(handlerTrigger.message).toBeNull();
      const messageTrigger = (
        await triggers.update(created.id, { message: "again" })
      )._unsafeUnwrap();
      expect(messageTrigger.handler).toBeNull();
      expect(messageTrigger.message).toBe("again");
    });

    it("keeps the next run when a cron trigger is saved with the same schedule", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(input({ targetIds: [dev.id] }), user, {
          now: at("2026-01-01T00:00:00Z"),
        })
      )._unsafeUnwrap();
      const updated = (
        await triggers.update(
          created.id,
          {
            schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
            message: "renamed message",
          },
          { now: at("2026-01-05T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(updated.nextRunAt).toEqual(created.nextRunAt);
    });

    it("records a failed run and reports it when the server cannot run the trigger", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler:
              "function handle() { return { messages: [{ text: 'x' }] }; }",
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      vi.spyOn(
        getContainer().cradle.secrets,
        "resolveForTrigger",
      ).mockRejectedValueOnce(new Error("cannot decrypt"));
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      const [run] = await triggers.runs(created.id, 1);
      expect(run?.status).toBe("failed");
      expect(fake.sent[0]?.content).toContain("could not run the trigger");
      expect(
        (await triggers.get(created.id))._unsafeUnwrap().nextRunAt,
      ).toEqual(at("2026-01-02T09:00:00Z"));
    });

    it("refuses hosts that are not public host names", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      for (const host of [
        "https://api.github.com",
        "localhost",
        "10.0.0.5",
        "169.254.169.254",
        "intranet",
        "db.internal",
      ]) {
        const created = await triggers.create(
          input({
            name: "hosts",
            targetIds: [dev.id],
            message: null,
            handler: "function handle() { return {}; }",
            allowedHosts: [host],
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        );
        expect(created._unsafeUnwrapErr().type).toBe("INVALID_HOST");
      }
      const created = (
        await triggers.create(
          input({
            name: "hosts",
            targetIds: [dev.id],
            message: null,
            handler: "function handle() { return {}; }",
            allowedHosts: [" API.GitHub.com "],
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(created.allowedHosts).toEqual(["api.github.com"]);
    });

    it("skips a cron run while its last message still waits on the desk", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(input({ targetIds: [dev.id] }), user, {
          now: at("2026-01-01T00:00:00Z"),
        })
      )._unsafeUnwrap();
      fake.queues.set(dev.id, [
        {
          submissionId: 1,
          text: "waiting",
          delivery: "steer",
          data: {
            from: { type: "trigger", triggerId: created.id, name: "daily" },
            sentAt: new Date().toISOString(),
          },
        },
      ]);
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      expect(fake.sent).toEqual([]);
      const [run] = await triggers.runs(created.id, 5);
      expect(run?.status).toBe("skipped");
      expect(
        (await triggers.get(created.id))._unsafeUnwrap().nextRunAt,
      ).toEqual(at("2026-01-02T09:00:00Z"));
    });

    it("drops messages to archived targets and does not fire paused triggers", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const ops = await newAgent("ops");
      const created = (
        await triggers.create(input({ targetIds: [dev.id, ops.id] }), user, {
          now: at("2026-01-01T00:00:00Z"),
        })
      )._unsafeUnwrap();
      await getContainer().cradle.agents.archive(ops.id);
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      expect(fake.sent.map((item) => item.agentId)).toEqual([dev.id]);
      const [run] = await triggers.runs(created.id, 5);
      expect(run?.log).toContainEqual({
        type: "dropped",
        to: ops.address,
        reason: "archived",
      });

      await triggers.pause(created.id);
      await scheduler(triggers).tick(at("2026-01-05T09:00:10Z"));
      expect(fake.sent).toHaveLength(1);
      const resumed = (
        await triggers.resume(created.id, at("2026-01-05T10:00:00Z"))
      )._unsafeUnwrap();
      expect(resumed.nextRunAt).toEqual(at("2026-01-06T09:00:00Z"));
    });
  });

  describe("handlers", () => {
    it("sends handler messages, keeps state and redacts granted secrets", async () => {
      const { secrets } = getContainer().cradle;
      const triggers = service();
      const dev = await newAgent("dev");
      const ops = await newAgent("ops");
      const secret = (
        await secrets.create({ key: "notion", description: "" })
      )._unsafeUnwrap();
      await secrets.setValue(secret.id, "ntn_secret_value");
      await grantToScope(secret.id, scopeId);
      triggers.fetch = vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ n: 2 }))),
      );
      const handler = `
        async function handle(event, trigger) {
          const res = await fetch("https://api.notion.com/v1/x");
          const { n } = await res.json();
          const count = (trigger.state?.count ?? 0) + n;
          return {
            messages: [{ to: "${ops.address}", text: "only ops " + trigger.secrets.notion }, { text: "count " + count }],
            state: { count },
          };
        }`;
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id, ops.id],
            message: null,
            handler,
            allowedHosts: ["api.notion.com"],
            secretKeys: ["notion"],
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(created.secretKeys).toEqual(["notion"]);

      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      expect(fake.sent.map((item) => [item.agentId, item.content])).toEqual([
        [ops.id, "only ops [secret notion]"],
        [dev.id, "count 2"],
        [ops.id, "count 2"],
      ]);
      expect((await triggers.get(created.id))._unsafeUnwrap().state).toEqual({
        count: 2,
      });

      await scheduler(triggers).tick(at("2026-01-02T09:00:10Z"));
      expect(fake.sent.at(-1)?.content).toContain("count 4");
    });

    it("gives the handler only granted secrets and redacts them in errors, logs and state", async () => {
      const { secrets } = getContainer().cradle;
      const triggers = service();
      const dev = await newAgent("dev");
      for (const [key, value] of [
        ["granted", "granted-secret-value"],
        ["other", "other-secret-value"],
      ] as const) {
        const secret = (
          await secrets.create({ key, description: "" })
        )._unsafeUnwrap();
        await secrets.setValue(secret.id, value);
        if (key === "granted") await grantToScope(secret.id, scopeId);
      }
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler: `function handle(e, t) {
              console.log("log " + t.secrets.granted);
              if (t.state?.fail) throw new Error("err " + t.secrets.granted);
              return { messages: [{ text: Object.keys(t.secrets).join(",") }], state: { fail: true, copy: t.secrets.granted } };
            }`,
            secretKeys: ["granted"],
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      const dry = await triggers.dryRun(created);
      expect(JSON.stringify(dry)).not.toContain("granted-secret-value");
      expect(dry.messages[0]?.text).toBe("granted");

      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      expect(fake.sent[0]?.content).toContain("granted");
      expect(fake.sent[0]?.content).not.toContain("other");
      const saved = (await triggers.get(created.id))._unsafeUnwrap();
      const redact = (text: string) => triggers.redact(text);
      expect(
        JSON.stringify(toTriggerDto(saved, redact, "https://app.test").state),
      ).toContain("[secret granted]");

      await scheduler(triggers).tick(at("2026-01-02T09:00:10Z"));
      const [failed] = await triggers.runs(created.id, 1);
      expect(failed?.status).toBe("failed");
      const runText = JSON.stringify(toTriggerRunDto(failed as never, redact));
      expect(runText).not.toContain("granted-secret-value");
      expect(runText).toContain("[secret granted]");
      expect(fake.sent.at(-1)?.content).not.toContain("granted-secret-value");

      (await triggers.update(created.id, { secretKeys: [] }))._unsafeUnwrap();
      const none = await triggers.dryRun(
        (await triggers.get(created.id))._unsafeUnwrap(),
        {
          handler:
            "function handle(e, t) { return { messages: [{ text: 'keys:' + Object.keys(t.secrets).length }] }; }",
        },
      );
      expect(none.messages[0]?.text).toBe("keys:0");
    });

    it("wakes nobody on an empty list", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler: "function handle() { return { messages: [] }; }",
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      expect(fake.sent).toEqual([]);
      const [run] = await triggers.runs(created.id, 5);
      expect(run?.status).toBe("empty");
    });

    it("counts a one-off trigger whose handler returns no messages as done, and does not pause it", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler: "function handle() { return { messages: [] }; }",
            schedule: { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T10:00:05Z"));
      const after = (await triggers.get(created.id))._unsafeUnwrap();
      expect(after.lastRunStatus).toBe("empty");
      expect(isDone(after)).toBe(true);
      expect(
        (
          await triggers.resume(created.id, at("2026-01-01T11:00:00Z"))
        )._unsafeUnwrap().nextRunAt,
      ).toBeNull();
      expect((await triggers.pause(created.id))._unsafeUnwrapErr().type).toBe(
        "TRIGGER_DONE",
      );
      expect(
        (await triggers.get(created.id))._unsafeUnwrap().pausedAt,
      ).toBeNull();
    });

    it("reports the first failure in a row once, keeps the state, and resets after a success", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler:
              "function handle(e, t) { return { messages: [{ to: 'someone', text: 'x' }], state: { n: 1 } }; }",
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      await scheduler(triggers).tick(at("2026-01-02T09:00:10Z"));
      expect(fake.sent).toHaveLength(1);
      expect(fake.sent[0]?.content).toContain("not a target");
      const failed = (await triggers.get(created.id))._unsafeUnwrap();
      expect(failed.failing).toBe(true);
      expect(failed.state).toBeNull();
      const runs = await triggers.runs(created.id, 5);
      expect(runs.map((run) => run.status)).toEqual(["failed", "failed"]);

      await triggers.update(created.id, {
        handler: "function handle() { return { messages: [{ text: 'ok' }] }; }",
      });
      await scheduler(triggers).tick(at("2026-01-03T09:00:10Z"));
      expect((await triggers.get(created.id))._unsafeUnwrap().failing).toBe(
        false,
      );
      expect(fake.sent.at(-1)?.content).toContain("ok");
    });

    it("dry-runs a handler without delivering or saving state", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const created = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler:
              "function handle() { console.log('hi'); return { messages: [{ text: 'a' }], state: { n: 1 } }; }",
          }),
          user,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      const result = await triggers.dryRun(created);
      expect(result).toEqual({
        messages: [{ to: dev.address, text: "a" }],
        response: null,
        newState: { n: 1 },
        error: null,
        log: [{ type: "console", text: "hi" }],
      });
      const other = await triggers.dryRun(created, {
        handler: "function handle() { throw new Error('no'); }",
      });
      expect(other.error).toBe("Error: no");
      expect(fake.sent).toEqual([]);
      expect((await triggers.get(created.id))._unsafeUnwrap().state).toBeNull();
    });
  });

  describe("ownership", () => {
    it("lets a person trigger wake agents of any scope and use only secrets granted to it", async () => {
      const { secrets } = getContainer().cradle;
      const triggers = service();
      const web = await newScope("Web");
      const api = await newScope("Api");
      const webDev = await newAgent("web-dev", false, web.id);
      const apiDev = await newAgent("api-dev", false, api.id);
      const token = (
        await secrets.create({ key: "token", description: "" })
      )._unsafeUnwrap();
      await secrets.setValue(token.id, "token-secret-value");
      const now = at("2026-01-01T00:00:00Z");

      const created = (
        await triggers.create(
          input({
            kind: "webhook",
            schedule: null,
            webhook: {
              purpose: "",
              maxBodyBytes: 1024 * 1024,
              maxRequestsPerHour: 60,
              signingSecret: { type: "generate" },
            },
            targetIds: [webDev.id, apiDev.id],
            message: null,
            handler:
              "function handle(e, t) { return { messages: [{ text: 'has:' + (t.secrets.token !== undefined) }] }; }",
            secretKeys: ["token"],
          }),
          user,
          { now },
        )
      )._unsafeUnwrap();
      expect(created.ownerAgentId).toBeNull();
      expect(created.targets.map((agent) => agent.id).toSorted()).toEqual(
        [webDev.id, apiDev.id].toSorted(),
      );
      expect(created.secretKeys).toEqual(["token", "webhook-daily"]);
      const granted = (await secrets.get(token.id))._unsafeUnwrap();
      expect(granted.grants.map((grant) => grant.recipient)).toEqual([
        { kind: "trigger", id: created.id, name: "daily" },
      ]);
      expect(
        (await secrets.find("webhook-daily"))._unsafeUnwrap().grants,
      ).toEqual([]);
      expect(
        (await secrets.usable({ kind: "agent", id: webDev.id })).map(
          (secret) => secret.key,
        ),
      ).toEqual([]);
      const resolved = await secrets.resolveForTrigger(created.id);
      expect(resolved.secrets).toEqual({ token: "token-secret-value" });
      expect(resolved.signingSecret).toBeTypeOf("string");
      expect(resolved.leftOut).toEqual([]);

      const unsigned = (
        await triggers.update(
          created.id,
          {
            webhook: {
              purpose: "",
              maxBodyBytes: 1024 * 1024,
              maxRequestsPerHour: 60,
              signingSecret: { type: "none" },
            },
          },
          { actor: user },
        )
      )._unsafeUnwrap();
      expect(unsigned.secretKeys).toEqual(["token"]);
      expect(
        (await secrets.find("webhook-daily"))._unsafeUnwrap().grants,
      ).toEqual([]);

      (
        await triggers.update(created.id, { secretKeys: [] }, { actor: user })
      )._unsafeUnwrap();
      expect((await secrets.get(token.id))._unsafeUnwrap().grants).toEqual([]);
      expect(
        (await secrets.history(token.id)).events.map((event) => event.change),
      ).toEqual(["revoked", "granted"]);

      const regranted = (
        await triggers.update(
          created.id,
          { secretKeys: ["token"] },
          { actor: user },
        )
      )._unsafeUnwrap();
      expect(regranted.secretKeys).toEqual(["token"]);
      const scheduled = (
        await triggers.create(
          input({
            name: "nightly",
            targetIds: [webDev.id],
            message: null,
            handler: "function handle() { return { messages: [] }; }",
            secretKeys: ["token"],
          }),
          user,
          { now },
        )
      )._unsafeUnwrap();
      const fixed = (
        await triggers.update(
          scheduled.id,
          { message: "Check CI" },
          { actor: user },
        )
      )._unsafeUnwrap();
      expect(fixed.secretKeys).toEqual([]);
      expect(
        (await secrets.get(token.id))
          ._unsafeUnwrap()
          .grants.map((grant) => grant.recipient.id),
      ).toEqual([created.id]);
    });

    it("refuses grants to triggers from agents and to agent triggers", async () => {
      const { secrets } = getContainer().cradle;
      const triggers = service();
      const dev = await newAgent("dev");
      const secret = (
        await secrets.create({ key: "token", description: "" })
      )._unsafeUnwrap();
      const personTrigger = (
        await triggers.create(
          input({
            targetIds: [dev.id],
            message: null,
            handler: "function handle() { return { messages: [] }; }",
          }),
          user,
        )
      )._unsafeUnwrap();
      const messageTrigger = (
        await triggers.create(
          input({ name: "fixed", targetIds: [dev.id] }),
          user,
        )
      )._unsafeUnwrap();
      const agentTrigger = (
        await triggers.create(input({ name: "mine", targetIds: [] }), {
          type: "agent",
          agentId: dev.id,
        })
      )._unsafeUnwrap();
      expect(
        (
          await secrets.grant(
            secret.id,
            [{ kind: "trigger", id: personTrigger.id }],
            {
              kind: "agent",
              id: dev.id,
              name: dev.name,
              address: dev.address,
            },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("GRANT_FORBIDDEN");
      expect(
        (
          await secrets.grant(
            secret.id,
            [{ kind: "trigger", id: agentTrigger.id }],
            kent,
          )
        )._unsafeUnwrapErr().type,
      ).toBe("RECIPIENT_NOT_FOUND");
      expect(
        (
          await secrets.grant(
            secret.id,
            [{ kind: "trigger", id: messageTrigger.id }],
            kent,
          )
        )._unsafeUnwrapErr().type,
      ).toBe("RECIPIENT_NOT_FOUND");
      (
        await secrets.grant(
          secret.id,
          [{ kind: "trigger", id: personTrigger.id }],
          kent,
        )
      )._unsafeUnwrap();
      (await triggers.delete(personTrigger.id, kent))._unsafeUnwrap();
      expect((await secrets.get(secret.id))._unsafeUnwrap().grants).toEqual([]);
      expect(
        (await secrets.history(secret.id)).events.map((event) => event.change),
      ).toEqual(["removed", "granted"]);
    });

    it("runs an agent trigger with the agent's access, leaves out lost secrets and names them in the log", async () => {
      const { secrets } = getContainer().cradle;
      const triggers = service();
      const web = await newScope("Web");
      const dev = await newAgent("dev", false, web.id);
      const other = await newAgent("other", false, web.id);
      const token = (
        await secrets.create({ key: "token", description: "" })
      )._unsafeUnwrap();
      await secrets.setValue(token.id, "token-secret-value");
      await secrets.create({ key: "npm", description: "" });
      await grantToScope(token.id, web.id);
      const owner = { type: "agent", agentId: dev.id } as const;

      expect(
        (
          await triggers.create(
            input({
              message: null,
              handler: "function handle() { return { messages: [] }; }",
              secretKeys: ["npm"],
            }),
            owner,
          )
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "SECRET_NOT_GRANTED", data: { key: "npm" } });

      const created = (
        await triggers.create(
          input({
            targetIds: [other.id],
            message: null,
            handler:
              "function handle(e, t) { return { messages: [{ text: 'has:' + (t.secrets.token !== undefined) }] }; }",
            secretKeys: ["token"],
          }),
          owner,
          { now: at("2026-01-01T00:00:00Z") },
        )
      )._unsafeUnwrap();
      expect(created.ownerAgentId).toBe(dev.id);
      expect(created.targets.map((agent) => agent.id)).toEqual([dev.id]);
      expect(created.unusableKeys).toEqual([]);
      await getContainer()
        .cradle.database.update(agentTable)
        .set({ archivedAt: new Date() })
        .where(eq(agentTable.id, dev.id));
      expect(
        (await triggers.get(created.id))._unsafeUnwrap().unusableKeys,
      ).toEqual(["token"]);
      await getContainer()
        .cradle.database.update(agentTable)
        .set({ archivedAt: null })
        .where(eq(agentTable.id, dev.id));

      await scheduler(triggers).tick(at("2026-01-01T09:00:10Z"));
      expect(fake.sent.at(-1)?.content).toContain("has:true");

      (
        await secrets.revoke(token.id, { kind: "scope", id: web.id }, kent)
      )._unsafeUnwrap();
      expect(
        (await triggers.get(created.id))._unsafeUnwrap().unusableKeys,
      ).toEqual(["token"]);
      await scheduler(triggers).tick(at("2026-01-02T09:00:10Z"));
      expect(fake.sent.at(-1)?.content).toContain("has:false");
      const [run] = await triggers.runs(created.id, 1);
      expect(run?.log).toContainEqual({
        type: "secret left out",
        key: "token",
      });
    });

    it("lets only the owner agent change its trigger, and people only person triggers", async () => {
      const triggers = service();
      const dev = await newAgent("dev");
      const other = await newAgent("other");
      const mine = (
        await triggers.create(input({ name: "mine", targetIds: [] }), {
          type: "agent",
          agentId: dev.id,
        })
      )._unsafeUnwrap();
      const theirs = (
        await triggers.create(input({ targetIds: [dev.id] }), user)
      )._unsafeUnwrap();

      expect(
        (
          await triggers.update(mine.id, { message: "x" }, { actor: user })
        )._unsafeUnwrapErr().type,
      ).toBe("OWNED_BY_AGENT");
      expect(
        (
          await triggers.update(
            mine.id,
            { message: "x" },
            { actor: { type: "agent", agentId: other.id } },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("TRIGGER_NOT_FOUND");
      expect(
        (
          await triggers.update(
            mine.id,
            { targetIds: [other.id] },
            { actor: { type: "agent", agentId: dev.id } },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("OWNED_BY_AGENT");
      expect(
        (
          await triggers.update(
            theirs.id,
            { message: "x" },
            { actor: { type: "agent", agentId: dev.id } },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("TRIGGER_NOT_FOUND");
      (
        await triggers.update(
          mine.id,
          { message: "changed" },
          { actor: { type: "agent", agentId: dev.id } },
        )
      )._unsafeUnwrap();
      (await triggers.pause(mine.id))._unsafeUnwrap();
    });

    it("never binds a signing secret to a key held by another secret", async () => {
      const { secrets } = getContainer().cradle;
      const triggers = service();
      const web = await newScope("Web");
      const dev = await newAgent("dev", false, web.id);
      const now = at("2026-01-01T00:00:00Z");
      const webhook = (signingSecret: SigningSecretChoice) =>
        input({
          kind: "webhook",
          schedule: null,
          webhook: {
            purpose: "",
            maxBodyBytes: 1024 * 1024,
            maxRequestsPerHour: 60,
            signingSecret,
          },
          targetIds: [dev.id],
          message: null,
          handler: "function handle() { return { messages: [] }; }",
        });
      const planted = (
        await secrets.declare({
          agent: {
            kind: "agent",
            id: dev.id,
            name: dev.name,
            address: dev.address,
          },
          key: "webhook-daily",
          description: undefined,
        })
      )._unsafeUnwrap();
      for (const type of ["generate", "user"] as const)
        expect(
          (
            await triggers.create(webhook({ type }), user, { now })
          )._unsafeUnwrapErr(),
        ).toEqual({ type: "SECRET_KEY_TAKEN", data: { key: "webhook-daily" } });
      expect(
        (
          await triggers.create(webhook({ type: "user" }), {
            type: "agent",
            agentId: dev.id,
          })
        )._unsafeUnwrapErr().type,
      ).toBe("SECRET_KEY_TAKEN");
      expect((await secrets.get(planted.id))._unsafeUnwrap().valueSetAt).toBe(
        null,
      );

      const created = (
        await triggers.create(
          webhook({ type: "generate", key: "hook-signing" }),
          user,
          { now },
        )
      )._unsafeUnwrap();
      const bound = (await secrets.find("hook-signing"))._unsafeUnwrap();
      (await secrets.delete(bound.id, kent))._unsafeUnwrap();
      const replacement = (
        await secrets.create({ key: "hook-signing", description: "" })
      )._unsafeUnwrap();
      await secrets.setValue(replacement.id, "replacement-value");
      expect(
        (
          await triggers.update(created.id, {
            webhook: {
              purpose: "",
              maxBodyBytes: 1024 * 1024,
              maxRequestsPerHour: 60,
              signingSecret: { type: "generate", key: "hook-signing" },
            },
          })
        )._unsafeUnwrapErr().type,
      ).toBe("SECRET_KEY_TAKEN");
      expect(
        (await secrets.resolveForTrigger(created.id)).signingSecret,
      ).toBeUndefined();

      const kept = (
        await triggers.update(created.id, {
          webhook: {
            purpose: "",
            maxBodyBytes: 1024 * 1024,
            maxRequestsPerHour: 60,
            signingSecret: { type: "generate", key: "hook-signing-2" },
          },
        })
      )._unsafeUnwrap();
      expect(kept.webhook?.signingSecretSet).toBe(true);
      const rotated = (
        await triggers.update(created.id, {
          webhook: {
            purpose: "",
            maxBodyBytes: 1024 * 1024,
            maxRequestsPerHour: 60,
            signingSecret: { type: "generate", key: "hook-signing-2" },
          },
        })
      )._unsafeUnwrap();
      expect(rotated.webhook?.signingSecretKey).toBe("hook-signing-2");
      const before = (await secrets.resolveForTrigger(created.id))
        .signingSecret;
      expect(
        (
          await triggers.update(
            created.id,
            {
              webhook: {
                purpose: "",
                maxBodyBytes: 1024 * 1024,
                maxRequestsPerHour: 60,
                signingSecret: { type: "generate", key: "hook-signing-2" },
              },
            },
            { actor: { type: "agent", agentId: dev.id } },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("TRIGGER_NOT_FOUND");
      const unchanged = (
        await triggers.update(created.id, { secretKeys: [] })
      )._unsafeUnwrap();
      expect(unchanged.webhook?.signingSecretKey).toBe("hook-signing-2");
      expect((await secrets.resolveForTrigger(created.id)).signingSecret).toBe(
        before,
      );
      const other = (
        await triggers.create(
          { ...webhook({ type: "none" }), name: "other" },
          user,
          { now },
        )
      )._unsafeUnwrap();
      expect(
        (
          await triggers.create(
            {
              ...webhook({ type: "generate", key: "orphan-key" }),
              name: "other",
            },
            user,
            { now },
          )
        )._unsafeUnwrapErr().type,
      ).toBe("NAME_TAKEN");
      expect((await secrets.find("orphan-key")).isErr()).toBe(true);
      expect(
        (
          await triggers.update(created.id, {
            name: other.name,
            webhook: {
              purpose: "",
              maxBodyBytes: 1024 * 1024,
              maxRequestsPerHour: 60,
              signingSecret: { type: "generate", key: "hook-signing-2" },
            },
          })
        )._unsafeUnwrapErr().type,
      ).toBe("NAME_TAKEN");
      expect((await secrets.resolveForTrigger(created.id)).signingSecret).toBe(
        before,
      );
    });
  });
});
