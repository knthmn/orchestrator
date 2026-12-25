import { randomUUID } from "node:crypto";
import { inspect } from "node:util";

import { DrizzleQueryError } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import type {
  DeskMessage,
  DeskSendError,
  DeskService,
} from "@/server/services/DeskService";
import {
  ReminderService,
  reminderTime,
} from "@/server/services/ReminderService";
import { TriggerScheduler } from "@/server/services/TriggerScheduler";
import { useTestDependencies } from "@/server/testUtils";

const at = (iso: string) => new Date(iso);
const now = at("2026-12-22T09:00:00Z");

describe("reminderTime", () => {
  it.each([
    [{ at: "2027-03-14T17:00:00+11:00" }, "2027-03-14T06:00:00.000Z"],
    [{ at: "2027-03-14T17:00+11:00" }, "2027-03-14T06:00:00.000Z"],
    [{ at: "2026-12-22T09:00:01Z" }, "2026-12-22T09:00:01.000Z"],
    [{ inMinutes: 1 }, "2026-12-22T09:01:00.000Z"],
    [{ inMinutes: 527_040 }, "2027-12-23T09:00:00.000Z"],
  ])("accepts %o", (input, expected) => {
    expect(reminderTime(input, now)._unsafeUnwrap().toISOString()).toBe(
      expected,
    );
  });

  it.each([
    [{}, "ONE_TIME_REQUIRED"],
    [{ at: "2027-03-14T17:00:00Z", inMinutes: 5 }, "ONE_TIME_REQUIRED"],
    [{ at: "2027-03-14T17:00:00" }, "INVALID_TIME"],
    [{ at: "2027-03-14T17:00" }, "INVALID_TIME"],
    [{ at: "2027-02-30T10:00:00Z" }, "INVALID_TIME"],
    [{ at: "2027-03-14" }, "INVALID_TIME"],
    [{ at: "tomorrow" }, "INVALID_TIME"],
    [{ at: "2026-12-22T09:00:00Z" }, "TIME_IN_PAST"],
    [{ at: "2027-12-23T09:00:01Z" }, "TIME_TOO_FAR"],
  ])("refuses %o", (input, type) => {
    expect(reminderTime(input, now)._unsafeUnwrapErr()).toEqual({ type });
  });
});

describe("ReminderService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  let sent: { agentId: string; message: DeskMessage }[];
  let send: ReturnType<typeof fakeSend>;

  const fakeSend = () =>
    vi.fn(
      (
        agentId: string,
        message: DeskMessage,
      ): Promise<Result<{ submissionId: number }, DeskSendError>> => {
        if (!sent.some((item) => item.message.requestId === message.requestId))
          sent.push({ agentId, message });
        return Promise.resolve(ok({ submissionId: sent.length }));
      },
    );

  beforeEach(async () => {
    await nukeAppState();
    sent = [];
    send = fakeSend();
  });

  function service() {
    const { database, logger } = getContainer().cradle;
    return new ReminderService({
      database,
      logger,
      desks: {
        send,
        recorded: (_agentId: string, requestId: string) =>
          Promise.resolve(
            sent.find((item) => item.message.requestId === requestId),
          ),
      } as unknown as DeskService,
    });
  }

  function scheduler(
    reminders: ReminderService,
    due = () => Promise.resolve([]),
  ) {
    return new TriggerScheduler({
      reminders,
      triggers: { due } as never,
      webhooks: { recover: () => Promise.resolve() } as never,
      ciDelivery: {
        tick: () => Promise.resolve(),
        nextDue: () => Promise.resolve(undefined),
      } as never,
      logger: getContainer().cradle.logger,
    });
  }

  async function newAgent() {
    const { database, modelPools, scopes } = getContainer().cradle;
    const id = randomUUID();
    await database.insert(agentTable).values({
      id,
      address: id.slice(0, 8),
      name: id,
      role: "",
      instructions: "",
      deskSessionId: randomUUID(),
      poolId: await modelPools.defaultPoolId(),
      scopeId: (await scopes.first()).id,
    });
    return id;
  }

  const later = at("2026-12-22T10:00:00Z");

  it("delivers a reminder once, also when it came due while the server was down", async () => {
    const agentId = await newAgent();
    const { id } = await service().create({
      agentId,
      message: "Check CI",
      dueAt: later,
    });

    await scheduler(service()).tick(now);
    expect(sent).toEqual([]);

    await scheduler(service()).tick(at("2026-12-23T10:00:00Z"));
    await scheduler(service()).tick(at("2026-12-23T10:01:00Z"));

    expect(send).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      {
        agentId,
        message: {
          content: "Check CI",
          requestId: `reminder:${id}`,
          from: { type: "reminder", reminderId: id },
        },
      },
    ]);
    expect(await service().list(agentId)).toEqual([]);
    expect((await service().cancel(id))._unsafeUnwrapErr()).toEqual({
      type: "REMINDER_DELIVERED",
    });
  });

  it("does not deliver a cancelled reminder after a restart", async () => {
    const agentId = await newAgent();
    const { id } = await service().create({
      agentId,
      message: "Check CI",
      dueAt: later,
    });
    const [due] = await service().due(later);

    expect((await service().cancel(id, { agentId })).isOk()).toBe(true);
    if (due !== undefined) await service().deliver(due);
    await scheduler(service()).tick(later);

    expect(send).not.toHaveBeenCalled();
    expect(await service().list(agentId)).toEqual([]);
  });

  it("refuses to cancel a reminder while its message goes to the desk", async () => {
    const agentId = await newAgent();
    const reminders = service();
    const { id } = await reminders.create({
      agentId,
      message: "Check CI",
      dueAt: later,
    });
    let cancelled;
    send.mockImplementationOnce(async () => {
      cancelled = await reminders.cancel(id);
      return ok({ submissionId: 1 });
    });

    await scheduler(reminders).tick(later);

    expect(cancelled).toEqual(err({ type: "REMINDER_DELIVERED" }));
  });

  it("finishes a delivery that a crash interrupted, with the same request", async () => {
    const agentId = await newAgent();
    await service().create({ agentId, message: "Check CI", dueAt: later });
    send.mockImplementationOnce((to, message) => {
      sent.push({ agentId: to, message });
      return Promise.reject(new Error("The process stopped"));
    });

    await scheduler(service()).tick(later);
    await scheduler(service()).tick(later);
    await scheduler(service()).tick(later);

    expect(send).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);
  });

  it("can cancel a reminder whose message did not reach the desk", async () => {
    const agentId = await newAgent();
    const { id } = await service().create({
      agentId,
      message: "Check CI",
      dueAt: later,
    });
    send.mockRejectedValueOnce(new Error("No database"));

    await scheduler(service()).tick(later);

    expect(await service().list(agentId)).toHaveLength(1);
    expect((await service().cancel(id)).isOk()).toBe(true);
    await scheduler(service()).tick(later);
    expect(sent).toEqual([]);
  });

  it("does not log the message when it cannot be saved", async () => {
    const agentId = await newAgent();
    await service().create({ agentId, message: "Check CI", dueAt: later });
    const failure = new DrizzleQueryError(
      "insert into desk_message",
      ["Check CI"],
      Object.assign(new Error("Connection lost"), { code: "08006" }),
    );
    send.mockRejectedValueOnce(failure);
    const error = vi.fn();
    const running = new TriggerScheduler({
      reminders: service(),
      triggers: { due: () => Promise.resolve([]) } as never,
      webhooks: { recover: () => Promise.resolve() } as never,
      ciDelivery: {
        tick: () => Promise.resolve(),
        nextDue: () => Promise.resolve(undefined),
      } as never,
      logger: { error } as never,
    });

    await running.tick(later);

    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toMatchObject({
      name: "DrizzleQueryError",
      code: "08006",
    });
    expect(inspect(error.mock.calls)).not.toContain("Check CI");
  });

  it("wakes for the nearest reminder", async () => {
    const agentId = await newAgent();
    const running = new TriggerScheduler({
      reminders: service(),
      triggers: {
        due: () => Promise.resolve([]),
        nearestRun: () => Promise.resolve(undefined),
      } as never,
      webhooks: { recover: () => Promise.resolve() } as never,
      ciDelivery: {
        tick: () => Promise.resolve(),
        nextDue: () => Promise.resolve(undefined),
      } as never,
      logger: getContainer().cradle.logger,
    });
    await service().create({
      agentId,
      message: "Check CI",
      dueAt: new Date(Date.now() + 2_000),
    });
    running.start();
    try {
      await expect.poll(() => sent.length, { timeout: 8_000 }).toBe(1);
    } finally {
      await running.stop();
    }
  });

  it("keeps a reminder pending while the desk is locked and drops it for an archived agent", async () => {
    const agentId = await newAgent();
    const { id } = await service().create({
      agentId,
      message: "Check CI",
      dueAt: later,
    });
    send.mockResolvedValueOnce(err({ type: "SESSION_LOCKED" } as never));
    await scheduler(service()).tick(later);
    expect((await service().list(agentId)).map((item) => item.id)).toEqual([
      id,
    ]);

    send.mockResolvedValueOnce(err({ type: "AGENT_ARCHIVED" }));
    await scheduler(service()).tick(later);
    await scheduler(service()).tick(later);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await service().list(agentId)).toEqual([]);
  });

  it("delivers reminders when the triggers cannot be read", async () => {
    const agentId = await newAgent();
    await service().create({ agentId, message: "Check CI", dueAt: later });

    await expect(
      scheduler(service(), () => Promise.reject(new Error("No triggers"))).tick(
        later,
      ),
    ).rejects.toThrow("No triggers");

    expect(sent).toHaveLength(1);
  });

  it("lists and cancels only the agent's own reminders, soonest first", async () => {
    const [mine, other] = [await newAgent(), await newAgent()];
    const reminders = service();
    const second = await reminders.create({
      agentId: mine,
      message: "Second",
      dueAt: at("2026-12-24T10:00:00Z"),
    });
    const first = await reminders.create({
      agentId: mine,
      message: "First",
      dueAt: later,
    });
    expect(await reminders.nearest()).toEqual(later);
    expect((await reminders.list(mine)).map((item) => item.id)).toEqual([
      first.id,
      second.id,
    ]);
    for (const id of [first.id, randomUUID(), "not-an-id"]) {
      expect(
        (await reminders.cancel(id, { agentId: other }))._unsafeUnwrapErr(),
      ).toEqual({ type: "REMINDER_NOT_FOUND" });
    }
    expect((await reminders.cancel(first.id)).isOk()).toBe(true);
    expect((await reminders.cancel(first.id)).isOk()).toBe(true);
    expect(await reminders.nearest()).toEqual(second.dueAt);
  });
});
