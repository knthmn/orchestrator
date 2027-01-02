import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  type EntryRecord,
  Harness,
  type SubmissionId,
  type SubmissionRecord,
} from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { and, eq, sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { AgentSessionUpdate } from "@/definitions/agentSession.defn";
import { SUBAGENT_REPORT_KIND } from "@/definitions/subagent.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { Drizzle } from "@/server/database/database";
import {
  durableEntryTable,
  durableSessionTable,
  durableTaskTable,
} from "@/server/database/durable.schema";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import {
  type AgentSessionInput,
  AgentSessionService,
} from "@/server/services/AgentSessionService";
import {
  DURABLE_SESSION_LOCK_NAMESPACE,
  DurableStorageService,
} from "@/server/services/DurableStorageService";
import { shutDownServices } from "@/server/shutdown";
import {
  chatMessages,
  type FakeEndpoint,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { seededAgent, useTestDependencies } from "@/server/testUtils";

describe("AgentSessionService", () => {
  const { getContainer } = useTestDependencies();
  let endpoint: FakeEndpoint;
  const held: { release: () => void; requests: number } = {
    release: () => {},
    requests: 0,
  };
  let holdNext = false;
  let holdOnToolResult = false;
  const services: AgentSessionService[] = [];
  const storages: DurableStorageService[] = [];

  async function hold() {
    held.requests++;
    await new Promise<void>((resolve) => {
      held.release = resolve;
    });
  }

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: async (body) => {
        const commands = bashCommands(lastUserText(body));
        if (commands.length > 0) {
          const messages = chatMessages(body);
          const lastUser = messages.findLastIndex(
            (message) => message.role === "user",
          );
          const results = messages
            .slice(lastUser)
            .filter((message) => message.role === "tool").length;
          if (results > 0 && holdOnToolResult) {
            holdOnToolResult = false;
            await hold();
          }
          const command = commands[results];
          if (command !== undefined) {
            return { toolCalls: [{ name: "bash", arguments: { command } }] };
          }
          return `Tool: ${lastToolResult(body) ?? ""}`;
        }
        const text = `Echo: ${lastUserText(body)}`;
        if (!holdNext) return text;
        holdNext = false;
        await hold();
        return text;
      },
    });
  });

  afterAll(async () => {
    await endpoint.close();
  });

  afterEach(async () => {
    held.release();
    held.requests = 0;
    holdNext = false;
    holdOnToolResult = false;
    await Promise.all(services.splice(0).map((service) => service.close()));
    await Promise.all(storages.splice(0).map((storage) => storage.close()));
  });

  function newService() {
    const cradle = getContainer().cradle;
    const durableStorage = new DurableStorageService({
      database: cradle.database,
      logger: cradle.logger,
    });
    const service = new AgentSessionService({
      database: cradle.database,
      logger: cradle.logger,
      modelPools: cradle.modelPools,
      runner: cradle.runner,
      agentExtensions: cradle.agentExtensions,
      durableStorage,
    } satisfies Partial<Cradle>);
    services.push(service);
    storages.push(durableStorage);
    return service;
  }

  describe("activity owner binding", () => {
    it("binds a standalone root to its session and releases it on close", async () => {
      const release = vi.fn();
      const bind = vi
        .spyOn(getContainer().cradle.modelPools, "bindActivityOwner")
        .mockReturnValue(release);
      try {
        const service = newService();
        const sessionId = await service.create();

        expect(bind).toHaveBeenCalledExactlyOnceWith(
          expect.any(String),
          sessionId,
        );
        expect(release).not.toHaveBeenCalled();

        await service.closeSession(sessionId);

        expect(release).toHaveBeenCalledTimes(1);
        await service.close();
        expect(release).toHaveBeenCalledTimes(1);
      } finally {
        bind.mockRestore();
      }
    });

    it("keeps one owner across desks and restores it when reopening", async () => {
      const releases = [vi.fn(), vi.fn(), vi.fn()] as const;
      const bind = vi
        .spyOn(getContainer().cradle.modelPools, "bindActivityOwner")
        .mockReturnValueOnce(releases[0])
        .mockReturnValueOnce(releases[1])
        .mockReturnValueOnce(releases[2]);
      try {
        const service = newService();
        const owner = randomUUID();
        const first = await service.create({ owner });
        await service.create({ owner });
        const firstProviderSessionId = bind.mock.calls[0]?.[0];
        const secondProviderSessionId = bind.mock.calls[1]?.[0];

        expect(firstProviderSessionId).toEqual(expect.any(String));
        expect(secondProviderSessionId).not.toBe(firstProviderSessionId);
        expect(bind.mock.calls.map(([, value]) => value)).toEqual([
          owner,
          owner,
        ]);
        await service.closeSession(first);
        expect(releases[0]).toHaveBeenCalledTimes(1);
        expect(releases[1]).not.toHaveBeenCalled();

        (await service.open(first))._unsafeUnwrap();

        expect(bind).toHaveBeenLastCalledWith(firstProviderSessionId, owner);
        await service.close();
        for (const release of releases) {
          expect(release).toHaveBeenCalledTimes(1);
        }
      } finally {
        bind.mockRestore();
      }
    });

    it("releases a binding when setup fails after the root is ready", async () => {
      const release = vi.fn();
      const bind = vi
        .spyOn(getContainer().cradle.modelPools, "bindActivityOwner")
        .mockReturnValue(release);
      const originalOpen = Harness.open.bind(Harness);
      const failure = new Error("Root setup failed");
      const open = vi
        .spyOn(Harness, "open")
        .mockImplementationOnce(async (...args) => {
          const harness = await originalOpen(...args);
          const originalRoot = harness.root.bind(harness);
          vi.spyOn(harness, "root").mockImplementationOnce(
            async (...rootArgs) => {
              const conversation = await originalRoot(...rootArgs);
              vi.spyOn(conversation, "agent").mockRejectedValueOnce(failure);
              return conversation;
            },
          );
          return harness;
        });
      try {
        const service = newService();
        await expect(service.create({ owner: randomUUID() })).rejects.toThrow(
          failure,
        );
        expect(bind).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledTimes(1);
        await service.close();
        expect(release).toHaveBeenCalledTimes(1);
      } finally {
        open.mockRestore();
        bind.mockRestore();
      }
    });
  });

  describe("without an available default pool", () => {
    it("leaves the input unanswered", async () => {
      const service = newService();
      const sessionId = await service.create();
      const watch = await watchSession(service, sessionId);

      const { submissionId } = (
        await service.send(sessionId, { content: "hello" })
      )._unsafeUnwrap();
      const settled = await watch.settled(submissionId);

      expect(settled).toMatchObject({
        status: "unanswered",
        reason: "no_model",
      });
      await vi.waitFor(async () => {
        expect((await service.activity([sessionId]))[0]).toMatchObject({
          working: false,
          failed: true,
        });
      });

      await new Promise((resolve) => setTimeout(resolve, 20));
      const before = Date.now();
      const againWatch = await watchSession(service, sessionId);
      const again = (
        await service.send(sessionId, { content: "again" })
      )._unsafeUnwrap();
      await againWatch.settled(again.submissionId);
      await vi.waitFor(async () => {
        const [second] = await service.activity([sessionId]);
        expect(second?.failed).toBe(true);
        expect(second?.lastRunStartedAt?.getTime()).toBeGreaterThanOrEqual(
          before,
        );
      });
    });
  });

  describe("with a configured default pool", () => {
    beforeAll(() => useEndpointAsPool(getContainer().cradle, endpoint));

    it("reports whether a desk works, and when its last run ran", async () => {
      const service = newService();
      const idle = await service.create();
      const sessionId = await service.create();
      const watch = await watchSession(service, sessionId);
      const fresh = await service.activity([idle, sessionId]);
      expect(fresh).toHaveLength(2);
      expect(fresh).toContainEqual({
        sessionId: idle,
        working: false,
        subagentsWorking: false,
        failed: false,
        lastRunStartedAt: undefined,
        lastRunEndedAt: undefined,
      });

      holdNext = true;
      const before = Date.now();
      const { submissionId } = (
        await service.send(sessionId, { content: "hello" })
      )._unsafeUnwrap();
      await expect.poll(() => held.requests, { timeout: 10_000 }).toBe(1);
      const [working] = await service.activity([sessionId]);
      expect(working).toMatchObject({ working: true, failed: false });
      expect(working?.lastRunEndedAt).toBeUndefined();
      expect(working?.lastRunStartedAt?.getTime()).toBeGreaterThanOrEqual(
        before,
      );

      held.release();
      await watch.settled(submissionId);
      await vi.waitFor(async () => {
        const [done] = await service.activity([sessionId]);
        expect(done).toMatchObject({ working: false, failed: false });
        expect(done?.lastRunEndedAt?.getTime()).toBeGreaterThanOrEqual(
          done?.lastRunStartedAt?.getTime() ?? Infinity,
        );
      }, 10_000);
    });

    it("reports a running subagent apart from the main conversation", async () => {
      const service = newService();
      const sessionId = await service.create();
      const { database } = getContainer().cradle;
      const [session] = await database
        .select({ key: durableSessionTable.key })
        .from(durableSessionTable)
        .where(eq(durableSessionTable.id, sessionId));
      const key = session?.key ?? 0;
      await database.insert(durableTaskTable).values({
        sessionKey: key,
        id: 1_000_000,
        conversationId: 1_000_000,
        kind: '"pi.generation"',
        status: "running",
        abortRequested: false,
        background: false,
        record: "{}",
      });
      try {
        expect((await service.activity([sessionId]))[0]).toMatchObject({
          working: false,
          subagentsWorking: true,
        });
      } finally {
        await database
          .delete(durableTaskTable)
          .where(
            and(
              eq(durableTaskTable.sessionKey, key),
              eq(durableTaskTable.id, 1_000_000),
            ),
          );
      }
    });

    it("counts a run from its first input when a steer joins it", async () => {
      const service = newService();
      const sessionId = await service.create();
      const watch = await watchSession(service, sessionId);
      const before = Date.now();
      holdOnToolResult = true;
      const first = (
        await service.send(sessionId, { content: "bash: true ;; bash: true" })
      )._unsafeUnwrap();
      await expect.poll(() => held.requests, { timeout: 10_000 }).toBe(1);
      const [started] = await service.activity([sessionId]);
      const steered = (
        await service.send(sessionId, {
          content: "also this",
          whenBusy: "steer",
        })
      )._unsafeUnwrap();
      held.release();
      await watch.settled(first.submissionId);
      await watch.settled(steered.submissionId);

      await vi.waitFor(async () => {
        const [done] = await service.activity([sessionId]);
        expect(done?.working).toBe(false);
        expect(done?.lastRunStartedAt).toEqual(started?.lastRunStartedAt);
      }, 10_000);
      expect(started?.lastRunStartedAt?.getTime()).toBeGreaterThanOrEqual(
        before,
      );
    });

    it("reports neither failed nor working after a stopped turn", async () => {
      const service = newService();
      const sessionId = await service.create();
      const watch = await watchSession(service, sessionId);
      holdNext = true;
      const next = (
        await service.send(sessionId, { content: "stop me" })
      )._unsafeUnwrap();
      await expect.poll(() => held.requests, { timeout: 10_000 }).toBe(1);

      (await service.stop(sessionId))._unsafeUnwrap();
      await watch.settled(next.submissionId);

      await vi.waitFor(async () => {
        expect((await service.activity([sessionId]))[0]).toMatchObject({
          working: false,
          failed: false,
        });
      }, 10_000);

      const before = Date.now();
      const afterWatch = await watchSession(service, sessionId);
      const after = (
        await service.send(sessionId, { content: "after the stop" })
      )._unsafeUnwrap();
      await afterWatch.settled(after.submissionId);
      await vi.waitFor(async () => {
        const [done] = await service.activity([sessionId]);
        expect(done?.lastRunEndedAt).toBeDefined();
        expect(done?.lastRunStartedAt?.getTime()).toBeGreaterThanOrEqual(
          before,
        );
      }, 10_000);
    });

    async function stopWhileSending(inputs: AgentSessionInput[]) {
      const service = newService();
      const sessionId = await service.create();
      holdNext = true;
      await service.send(sessionId, { content: "stop me" });
      await expect.poll(() => held.requests, { timeout: 10_000 }).toBe(1);

      const [stopped, ...sent] = await Promise.all([
        service.stop(sessionId),
        ...inputs.map((input) =>
          service.send(sessionId, { ...input, whenBusy: "followUp" }),
        ),
      ]);
      const settled = [];
      for (const result of sent) {
        const { submissionId } = result._unsafeUnwrap();
        settled.push(
          (await service.settled(sessionId, submissionId))._unsafeUnwrap()
            .status,
        );
      }
      return { withdrawn: stopped._unsafeUnwrap(), settled };
    }

    it("answers every message that arrives during a stop", async () => {
      const { withdrawn, settled } = await stopWhileSending(
        Array.from({ length: 8 }, (_, index) => ({
          content: `during ${String(index)}`,
        })),
      );
      expect(withdrawn).toEqual([]);
      expect(settled).toEqual(Array.from({ length: 8 }, () => "done"));
    });

    it("answers a message that arrives between overlapping stops", async () => {
      const service = newService();
      const sessionId = await service.create();
      holdNext = true;
      await service.send(sessionId, { content: "stop me" });
      await expect.poll(() => held.requests, { timeout: 10_000 }).toBe(1);
      await service.send(sessionId, { content: "queued" });

      const [first, sent, second] = await Promise.all([
        service.stop(sessionId),
        service.send(sessionId, { content: "between" }),
        service.stop(sessionId),
      ]);

      expect(first._unsafeUnwrap()).toMatchObject([{ text: "queued" }]);
      expect(second._unsafeUnwrap()).toEqual(first._unsafeUnwrap());
      const { submissionId } = sent._unsafeUnwrap();
      expect(
        (await service.settled(sessionId, submissionId))._unsafeUnwrap().status,
      ).toBe("done");
    });

    it("withdraws subagent reports that arrive during a stop", async () => {
      const { withdrawn, settled } = await stopWhileSending([
        { content: "report 1", entry: { kind: SUBAGENT_REPORT_KIND } },
        { content: "report 2", entry: { kind: SUBAGENT_REPORT_KIND } },
      ]);
      expect(withdrawn).toEqual([]);
      expect(settled).toEqual(["unanswered", "unanswered"]);
    });

    it("streams the answer of a full turn", async () => {
      const service = newService();
      const sessionId = await service.create();
      const watch = await watchSession(service, sessionId);

      const { submissionId } = (
        await service.send(sessionId, { content: "hello" })
      )._unsafeUnwrap();
      const settled = await watch.settled(submissionId);

      expect(settled.status).toBe("done");
      expect(watch.answers()).toEqual(["Echo: hello"]);
    });

    it("loads the entries before the newest ones", async () => {
      const service = newService();
      const sessionId = await service.create();
      for (const content of ["one", "two", "three"]) {
        const sent = await service.send(sessionId, { content });
        (
          await service.settled(sessionId, sent._unsafeUnwrap().submissionId)
        )._unsafeUnwrap();
      }
      const newest = (await firstUpdate(service, sessionId)).entries;
      const last = newest.at(-1);
      if (last === undefined) throw new Error("No entries");

      const page = (
        await service.history(sessionId, last.id, 2)
      )._unsafeUnwrap();

      expect(page.entries.map((entry) => entry.id)).toEqual(
        newest.slice(-3, -1).map((entry) => entry.id),
      );
      expect(page.hasEarlier).toBe(true);
      const start = (
        await service.history(sessionId, newest[0]?.id ?? last.id, 50)
      )._unsafeUnwrap();
      expect(start).toEqual({ entries: [], hasEarlier: false });
    });

    it("stores each entry before an update shows it", async () => {
      const { database } = getContainer().cradle;
      const service = newService();
      const sessionId = await service.create();
      const stored: boolean[] = [];
      const watch = await watchSession(service, sessionId, async (update) => {
        for (const entry of update.entries) {
          const rows = await database
            .select({ id: durableEntryTable.id })
            .from(durableEntryTable)
            .innerJoin(
              durableSessionTable,
              eq(durableSessionTable.key, durableEntryTable.sessionKey),
            )
            .where(
              and(
                eq(durableSessionTable.id, sessionId),
                eq(durableEntryTable.id, entry.id),
              ),
            );
          stored.push(rows.length === 1);
        }
      });

      const { submissionId } = (
        await service.send(sessionId, { content: "hello" })
      )._unsafeUnwrap();
      await watch.settled(submissionId);

      expect(stored.length).toBeGreaterThan(0);
      expect(stored.every(Boolean)).toBe(true);
    });

    it("answers two sessions at the same time", async () => {
      const service = newService();
      const [first, second] = await Promise.all([
        service.create(),
        service.create(),
      ]);
      const [firstWatch, secondWatch] = await Promise.all([
        watchSession(service, first),
        watchSession(service, second),
      ]);

      holdNext = true;
      const firstSent = await service.send(first, { content: "one" });
      await expect.poll(() => held.requests).toBe(1);
      const secondSent = await service.send(second, { content: "two" });
      await secondWatch.settled(secondSent._unsafeUnwrap().submissionId);
      expect(firstWatch.answers()).toEqual([]);
      held.release();
      await firstWatch.settled(firstSent._unsafeUnwrap().submissionId);

      expect(firstWatch.answers()).toEqual(["Echo: one"]);
      expect(secondWatch.answers()).toEqual(["Echo: two"]);
    });

    it("returns the first submission for a repeated request ID", async () => {
      const service = newService();
      const sessionId = await service.create();

      const first = await service.send(sessionId, {
        content: "hello",
        requestId: "request-1",
      });
      const again = await service.send(sessionId, {
        content: "hello",
        requestId: "request-1",
      });

      expect(again._unsafeUnwrap()).toEqual(first._unsafeUnwrap());
    });

    it("refuses an unknown session", async () => {
      const service = newService();

      const sent = await service.send(randomUUID(), { content: "hello" });
      const updates = await service.updates(randomUUID(), undefined);

      expect(sent._unsafeUnwrapErr()).toEqual({ type: "SESSION_NOT_FOUND" });
      expect(updates._unsafeUnwrapErr()).toEqual({ type: "SESSION_NOT_FOUND" });
    });

    it("opens a session with a known ID, creating it", async () => {
      const service = newService();
      const sessionId = randomUUID();

      (await service.open(sessionId))._unsafeUnwrap();
      const watch = await watchSession(service, sessionId);
      const { submissionId } = (
        await service.send(sessionId, { content: "hello" })
      )._unsafeUnwrap();

      expect((await watch.settled(submissionId)).status).toBe("done");
    });

    it("continues a turn that a restart interrupted", async () => {
      const before = newService();
      const sessionId = await before.create();
      holdNext = true;
      (await before.send(sessionId, { content: "hello" }))._unsafeUnwrap();
      await expect.poll(() => held.requests).toBe(1);

      await before.close();
      const completions = () =>
        endpoint.requests.filter((request) =>
          request.path.endsWith("/chat/completions"),
        ).length;
      const requestsBefore = completions();
      const after = newService();
      expect(await after.resumeInterrupted()).toBe(true);
      await expect.poll(completions).toBeGreaterThan(requestsBefore);
      await expect
        .poll(async () => {
          const entries = await snapshotEntries(after, sessionId);
          return {
            users: entries.filter((entry) => entry.kind === "pi.user").length,
            answers: answerTexts(entries),
          };
        })
        .toEqual({ users: 1, answers: ["Echo: hello"] });
    });

    async function strandedInput(sessionId: string, input: AgentSessionInput) {
      const service = newService();
      (await service.open(sessionId))._unsafeUnwrap();
      holdNext = true;
      await service.send(sessionId, { content: "stop me" });
      await expect.poll(() => held.requests, { timeout: 10_000 }).toBe(1);
      const [, sent] = await Promise.all([
        service.stop(sessionId, { background: true }),
        service.send(sessionId, input),
      ]);
      expect((await service.queued(sessionId))._unsafeUnwrap()).toHaveLength(1);
      await service.close();
      return sent._unsafeUnwrap().submissionId;
    }

    it("answers a message that a restart after a stop left queued", async () => {
      const sessionId = randomUUID();
      const submissionId = await strandedInput(sessionId, { content: "late" });

      const after = newService();
      expect(await after.resumeInterrupted()).toBe(true);

      const settled = await after.settled(sessionId, submissionId);
      expect(settled._unsafeUnwrap().status).toBe("done");
      expect(answerTexts(await snapshotEntries(after, sessionId))).toContain(
        "Echo: late",
      );
    });

    it("answers a message when a restart interrupts the stop itself", async () => {
      const before = newService();
      const sessionId = await before.create();
      holdNext = true;
      await before.send(sessionId, { content: "stop me" });
      await expect.poll(() => held.requests, { timeout: 10_000 }).toBe(1);
      const stopping = before.stop(sessionId).catch(() => undefined);
      const sent = await before.send(sessionId, { content: "late" });
      await before.close();
      await stopping;

      const after = newService();
      expect(await after.resumeInterrupted()).toBe(true);

      const { submissionId } = sent._unsafeUnwrap();
      const settled = await after.settled(sessionId, submissionId);
      expect(settled._unsafeUnwrap().status).toBe("done");
    });

    it("retries the recovery of a queued message after a failure", async () => {
      const sessionId = randomUUID();
      const submissionId = await strandedInput(sessionId, { content: "late" });
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const after = newService();
        (await after.open(sessionId))._unsafeUnwrap();
        const { database } = getContainer().cradle;
        const select = database.select.bind(database);
        let failed = false;
        const spy = vi
          .spyOn(database, "select")
          .mockImplementation((fields: Parameters<typeof select>[0]) => {
            if (!failed && fields["id"] === agentTable.id) {
              failed = true;
              throw new Error("database down");
            }
            return select(fields);
          });
        try {
          await after.resumeInterruptedIfDue();
          await expect.poll(() => failed).toBe(true);
        } finally {
          spy.mockRestore();
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect((await after.queued(sessionId))._unsafeUnwrap()).toHaveLength(1);

        vi.advanceTimersByTime(31_000);
        await after.resumeInterruptedIfDue();
        const settled = await after.settled(sessionId, submissionId);
        expect(settled._unsafeUnwrap().status).toBe("done");
      } finally {
        vi.useRealTimers();
      }
    });

    it("recovers no session once the service is closed", async () => {
      const sessionId = randomUUID();
      await strandedInput(sessionId, { content: "late" });

      const closing = newService();
      const resumed = closing.resumeInterrupted();
      await closing.close();
      await resumed;
      await new Promise((resolve) => setTimeout(resolve, 500));

      const after = newService();
      expect((await after.queued(sessionId))._unsafeUnwrap()).toHaveLength(1);
    });

    it("does not answer a message left queued for an archived agent", async () => {
      const { cradle } = getContainer();
      const agent = await seededAgent(cradle);
      const sessionId = agent.deskSessionId;
      await strandedInput(sessionId, { content: "late" });
      await cradle.database
        .update(agentTable)
        .set({ archivedAt: new Date() })
        .where(eq(agentTable.id, agent.id));

      const after = newService();
      expect(await after.resumeInterrupted()).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect((await after.queued(sessionId))._unsafeUnwrap()).toHaveLength(1);
    });

    it("continues a turn after the session loses its lock", async () => {
      const { database } = getContainer().cradle;
      const service = newService();
      const sessionId = await service.create();
      const before = await watchSession(service, sessionId);
      holdNext = true;
      const { submissionId } = (
        await service.send(sessionId, { content: "again" })
      )._unsafeUnwrap();
      await expect.poll(() => held.requests).toBe(1);

      const lost = await lockHolder(database, sessionId);
      await database.execute(sql`SELECT pg_terminate_backend(${lost})`);
      await before.ended;
      held.release();
      holdNext = true;
      const after = await watchSession(service, sessionId);
      await expect.poll(() => held.requests, { timeout: 15_000 }).toBe(2);
      held.release();
      const settled = await after.settled(submissionId);

      expect(settled.status).toBe("done");
      expect(after.answers()).toEqual(["Echo: again"]);
      const holder = await lockHolder(database, sessionId);
      expect(holder).toBeDefined();
      expect(holder).not.toBe(lost);
    });

    it("ends the updates when their signal aborts", async () => {
      const service = newService();
      const sessionId = await service.create();
      const watch = await watchSession(service, sessionId);
      await expect.poll(() => watch.loaded()).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 20));

      watch.stop();

      await expect(watch.ended).resolves.toBeUndefined();
    });

    it("resumes only sessions with unfinished work", async () => {
      const finished = newService();
      const sessionId = await finished.create();
      const watch = await watchSession(finished, sessionId);
      const sent = await finished.send(sessionId, { content: "hello" });
      await watch.settled(sent._unsafeUnwrap().submissionId);
      await finished.close();

      await newService().resumeInterrupted();

      expect(
        (await newService().send(sessionId, { content: "x" })).isOk(),
      ).toBe(true);
    });

    it("retries resuming later after a failed or incomplete attempt", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const service = newService();
        const resume = vi
          .spyOn(service, "resumeInterrupted")
          .mockRejectedValueOnce(new Error("database down"))
          .mockResolvedValueOnce(false)
          .mockResolvedValue(true);

        await service.resumeInterruptedIfDue();
        await service.resumeInterruptedIfDue();
        expect(resume).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(31_000);
        await service.resumeInterruptedIfDue();
        vi.advanceTimersByTime(31_000);
        await service.resumeInterruptedIfDue();
        vi.advanceTimersByTime(31_000);
        await service.resumeInterruptedIfDue();

        expect(resume).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });

    it("reports an incomplete resume while another process holds a session", async () => {
      const owner = newService();
      const sessionId = await owner.create();
      holdNext = true;
      (await owner.send(sessionId, { content: "hello" }))._unsafeUnwrap();
      await expect.poll(() => held.requests).toBe(1);

      const blocked = newService();
      expect(await blocked.resumeInterrupted()).toBe(false);
      await blocked.close();
      held.release();
      await owner.close();
      expect(await newService().resumeInterrupted()).toBe(true);
    });

    describe("tools", () => {
      const runner = () => getContainer().cradle.runner as TestLocalRunner;

      it("runs bash in the owner's work folder", async () => {
        const service = newService();
        const sessionId = await service.create({ owner: "agent-a" });
        const watch = await watchSession(service, sessionId);

        const { submissionId } = (
          await service.send(sessionId, {
            content: "bash: echo hello > note.txt && pwd",
          })
        )._unsafeUnwrap();
        const settled = await watch.settled(submissionId);

        expect(settled.status).toBe("done");
        const work = runner().workFolder("agent-a");
        expect(watch.answers()).toEqual([`Tool: ${work}\n`]);
        expect(readFileSync(join(work, "note.txt"), "utf8")).toBe("hello\n");
        expect(
          runner().calls.filter((call) => call.owner === "agent-a"),
        ).toContainEqual({ owner: "agent-a", cwd: "/work" });
      });

      it("uses the session ID as the owner by default", async () => {
        const service = newService();
        const sessionId = await service.create();
        const watch = await watchSession(service, sessionId);

        const { submissionId } = (
          await service.send(sessionId, { content: "bash: true" })
        )._unsafeUnwrap();
        await watch.settled(submissionId);

        expect(runner().calls.map((call) => call.owner)).toContain(sessionId);
      });

      it("shares the work folder between sessions of one owner only", async () => {
        const service = newService();
        const [first, second, other] = await Promise.all([
          service.create({ owner: "agent-b" }),
          service.create({ owner: "agent-b" }),
          service.create({ owner: "agent-c" }),
        ]);
        const ask = async (sessionId: string, content: string) => {
          const watch = await watchSession(service, sessionId);
          const sent = await service.send(sessionId, { content });
          await watch.settled(sent._unsafeUnwrap().submissionId);
          return watch.answers();
        };

        await ask(first, "bash: echo shared > shared.txt");

        expect(await ask(second, "bash: cat shared.txt")).toEqual([
          "Tool: shared\n",
        ]);
        const answer = (await ask(other, "bash: cat shared.txt")).join("");
        expect(answer).toContain("No such file");
      });

      it("refuses an owner that is not a safe folder name", async () => {
        await expect(newService().create({ owner: "../x" })).rejects.toThrow(
          "Invalid machine owner",
        );
      });

      it("reaches the same machine after a restart", async () => {
        const before = newService();
        const sessionId = await before.create({ owner: "agent-d" });
        holdOnToolResult = true;
        const { submissionId } = (
          await before.send(sessionId, {
            content: "bash: echo one >> log.txt ;; bash: echo two >> log.txt",
          })
        )._unsafeUnwrap();
        await expect.poll(() => held.requests).toBe(1);

        await before.close();
        const after = newService();
        const watch = await watchSession(after, sessionId);
        await after.resumeInterrupted();
        const settled = await watch.settled(submissionId);

        expect(settled.status).toBe("done");
        expect(
          readFileSync(join(runner().workFolder("agent-d"), "log.txt"), "utf8"),
        ).toBe("one\ntwo\n");
      });
    });

    it("stores the result of a tool that ends during shutdown, and runs the next one after the restart", async () => {
      const { agentExtensions, logger, runner } = getContainer().cradle;
      const local = runner as TestLocalRunner;
      const before = newService();
      const sessionId = await before.create({ owner: "agent-shutdown" });
      await before.configure(sessionId, {
        extensions: [
          CodingTools,
          agentExtensions.machineNotices,
          agentExtensions.shutdown,
        ],
      });
      const log = join(local.workFolder("agent-shutdown"), "log.txt");
      const notice = vi
        .spyOn(local, "takeNotice")
        .mockImplementationOnce(async () => {
          await new Promise((resolve) => setTimeout(resolve, 300));
          return undefined;
        });
      try {
        const { submissionId } = (
          await before.send(sessionId, {
            content:
              "bash: echo one >> log.txt; sleep 1; echo FINISHED ;; bash: echo two >> log.txt; cat log.txt",
          })
        )._unsafeUnwrap();
        await expect
          .poll(() => existsSync(log), { timeout: 10_000 })
          .toBe(true);

        const done = () => Promise.resolve();
        await shutDownServices({
          logger,
          agentSessions: before,
          attachments: { stop: done },
          modelQuota: { stop: done },
          metricsSampler: { stop: done },
          triggerScheduler: { stop: done },
          metrics: { stop: done },
          skills: { flush: done },
          runner: {
            stopAdmission: () => {
              local.stopAdmission();
            },
            close: done,
          },
        } as unknown as Parameters<typeof shutDownServices>[0]);
        expect(readFileSync(log, "utf8")).toBe("one\n");

        local.stopping = false;
        const after = newService();
        const watch = await watchSession(after, sessionId);
        await after.resumeInterrupted();
        const settled = await watch.settled(submissionId);

        expect(settled.status).toBe("done");
        expect(watch.answers()).toEqual(["Tool: one\ntwo\n"]);
        const sent = JSON.stringify(endpoint.bodies.at(-1));
        expect(sent).toContain("FINISHED");
        expect(sent).not.toContain("interrupted");
      } finally {
        local.stopping = false;
        notice.mockRestore();
      }
    });

    it("holds a new tool while the server stops, without waiting for it", async () => {
      const { agentExtensions, runner } = getContainer().cradle;
      const local = runner as TestLocalRunner;
      const service = newService();
      const sessionId = await service.create({ owner: "agent-held" });
      await service.configure(sessionId, {
        extensions: [CodingTools, agentExtensions.shutdown],
      });
      const watch = await watchSession(service, sessionId);
      const ran = join(local.workFolder("agent-held"), "ran.txt");
      const sleeping = async () => {
        const rows = await getContainer()
          .cradle.database.select({ status: durableTaskTable.status })
          .from(durableTaskTable)
          .innerJoin(
            durableSessionTable,
            eq(durableSessionTable.key, durableTaskTable.sessionKey),
          )
          .where(
            and(
              eq(durableSessionTable.id, sessionId),
              eq(durableTaskTable.kind, '"pi.tool"'),
            ),
          );
        return rows.map(({ status }) => status);
      };
      local.stopping = true;
      try {
        const { submissionId } = (
          await service.send(sessionId, {
            content: "bash: echo ran | tee ran.txt",
          })
        )._unsafeUnwrap();
        await expect.poll(sleeping, { timeout: 10_000 }).toEqual(["sleeping"]);
        expect(existsSync(ran)).toBe(false);
        const started = Date.now();
        await service.waitForTools(10_000);
        expect(Date.now() - started).toBeLessThan(2_000);

        local.stopping = false;
        await watch.settled(submissionId);
        expect(watch.answers()).toEqual(["Tool: ran\n"]);
      } finally {
        local.stopping = false;
      }
    });

    it("refuses a session another process holds", async () => {
      const sessionId = await newService().create();

      const sent = await newService().send(sessionId, { content: "hello" });

      expect(sent._unsafeUnwrapErr()).toEqual({ type: "SESSION_LOCKED" });
    });
  });
});

function bashCommands(text: string): string[] {
  if (!text.startsWith("bash:")) return [];
  return text.split(";;").map((part) => part.trim().replace(/^bash:\s*/, ""));
}

async function lockHolder(database: Drizzle, sessionId: string) {
  const result = await database.execute<{ pid: number }>(sql`
    SELECT l.pid FROM pg_locks l
    JOIN durable_session s ON s.key = l.objid::integer
    WHERE l.locktype = 'advisory'
      AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND l.classid = ${DURABLE_SESSION_LOCK_NAMESPACE}
      AND l.objsubid = 2
      AND l.granted
      AND s.id = ${sessionId}
  `);
  return result.rows[0]?.pid;
}

async function firstUpdate(service: AgentSessionService, sessionId: string) {
  const updates = (await service.updates(sessionId, undefined))._unsafeUnwrap();
  const first = await updates.next();
  await updates.return(undefined);
  if (first.done === true) throw new Error("No update");
  return first.value;
}

async function snapshotEntries(
  service: AgentSessionService,
  sessionId: string,
): Promise<readonly EntryRecord[]> {
  return (await firstUpdate(service, sessionId)).entries;
}

function answerTexts(entries: readonly EntryRecord[]): string[] {
  return entries.flatMap((entry) =>
    (entry.model ?? []).flatMap((message) =>
      message.role === "assistant"
        ? message.content.flatMap((block) =>
            block.type === "text" ? [block.text] : [],
          )
        : [],
    ),
  );
}

type SessionWatch = {
  ended: Promise<void>;
  stop: () => void;
  settled: (id: SubmissionId) => Promise<SubmissionRecord>;
  answers: () => string[];
  loaded: () => boolean;
};

async function watchSession(
  service: AgentSessionService,
  sessionId: string,
  onUpdate?: (update: AgentSessionUpdate) => Promise<void>,
): Promise<SessionWatch> {
  const controller = new AbortController();
  const updates = (
    await service.updates(sessionId, controller.signal)
  )._unsafeUnwrap();
  const entries: EntryRecord[] = [];
  let loaded = false;
  const ended = (async () => {
    for await (const update of updates) {
      await onUpdate?.(update);
      if (update.reset) {
        loaded = true;
        continue;
      }
      if (update.replace) entries.length = 0;
      entries.push(...update.entries);
    }
  })();
  return {
    ended,
    stop: () => {
      controller.abort();
    },
    async settled(id) {
      const record = (await service.settled(sessionId, id))._unsafeUnwrap();
      const answer = record.status === "done" ? record.answer : undefined;
      if (answer !== undefined) {
        await expect
          .poll(() => entries.some((entry) => entry.id === answer))
          .toBe(true);
      }
      controller.abort();
      return record;
    },
    answers: () => answerTexts(entries),
    loaded: () => loaded,
  };
}
