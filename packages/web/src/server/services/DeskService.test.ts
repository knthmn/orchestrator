import type {
  EntryRecord,
  SubmissionId,
  SubmissionRecord,
} from "@earendil-works/pi-durable";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import type { DeskQueuedMessage } from "@/definitions/desk.defn";
import { agentTable } from "@/server/database/agent.schema";
import { durableSessionTable } from "@/server/database/durable.schema";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { AgentSessionService } from "@/server/services/AgentSessionService";
import { DeskService } from "@/server/services/DeskService";
import { DurableStorageService } from "@/server/services/DurableStorageService";
import {
  type FakeEndpoint,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;

describe("DeskService", () => {
  const { getContainer } = useTestDependencies();
  let endpoint: FakeEndpoint;
  let holdNext = false;
  let failNext = false;
  const held = { release: () => {}, requests: 0 };
  let requestCount = 0;

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        if (
          lastUserText(body).includes("run pwd") &&
          lastToolResult(body) === undefined
        ) {
          return {
            toolCalls: [{ name: "bash", arguments: { command: "pwd" } }],
          };
        }
        const text = `Echo: ${lastUserText(body)}`;
        if (failNext) {
          failNext = false;
          held.requests++;
          return new Promise((resolve) => {
            held.release = () => {
              resolve({ status: 400 });
            };
          });
        }
        if (!holdNext) return text;
        holdNext = false;
        return (async function* () {
          yield "Partial ";
          held.requests++;
          await new Promise<void>((resolve) => {
            held.release = resolve;
          });
          yield text;
        })();
      },
    });
    await useEndpointAsMediumTier(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    held.release();
    held.requests = 0;
    await Promise.all(services.splice(0).map((service) => service.close()));
    await Promise.all(storages.splice(0).map((storage) => storage.close()));
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(eq(agentTable.name, "lead"));
  });

  afterAll(async () => {
    await endpoint.close();
  });

  const services: AgentSessionService[] = [];
  const storages: DurableStorageService[] = [];

  /** Desks with their own sessions and lock connection, as in a new process. */
  function newDesks() {
    const { database, logger, modelTiers, runner } = getContainer().cradle;
    const durableStorage = new DurableStorageService({ database, logger });
    const agentSessions = new AgentSessionService({
      database,
      logger,
      modelTiers,
      durableStorage,
      runner,
    });
    services.push(agentSessions);
    storages.push(durableStorage);
    return new DeskService({ database, agentSessions });
  }

  const nextRequestId = () => `request-${String(++requestCount)}`;

  it("creates the lead's desk once", async () => {
    const { database } = getContainer().cradle;
    const desks = newDesks();

    const [first, second] = await Promise.all([
      desks.session("lead"),
      desks.session("lead"),
    ]);
    const again = await desks.session("lead");

    const sessionId = first._unsafeUnwrap();
    expect(second._unsafeUnwrap()).toBe(sessionId);
    expect(again._unsafeUnwrap()).toBe(sessionId);
    const agents = await database.select().from(agentTable);
    expect(agents).toMatchObject([{ name: "lead", deskSessionId: sessionId }]);
    const sessions = await database
      .select()
      .from(durableSessionTable)
      .where(eq(durableSessionTable.id, sessionId));
    expect(sessions).toHaveLength(1);
  });

  it("runs the desk's tools on its agent's machine", async () => {
    const { database, runner } = getContainer().cradle;
    const desks = newDesks();
    const watch = await watchDesk(desks);

    const { submissionId } = (
      await desks.send("lead", {
        content: "run pwd",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await watch.settled(submissionId);

    const [agent] = await database
      .select()
      .from(agentTable)
      .where(eq(agentTable.name, "lead"));
    expect((runner as TestLocalRunner).calls).toContainEqual({
      owner: agent?.id,
      cwd: "/work",
    });
  });

  it("places a message with its sender and answers it", async () => {
    const desks = newDesks();
    const watch = await watchDesk(desks);

    const { submissionId } = (
      await desks.send("lead", {
        content: "hello",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    const settled = await watch.settled(submissionId);

    expect(settled.status).toBe("done");
    const message = watch
      .entries()
      .find((entry) => entry.kind === "desk.message");
    expect(message?.data).toMatchObject({ from });
    expect(watch.answers()).toEqual(["Echo: hello"]);
  });

  it("queues a message sent during an answer and answers it next", async () => {
    const desks = newDesks();
    const watch = await watchDesk(desks);
    holdNext = true;
    const first = (
      await desks.send("lead", {
        content: "one",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await expect.poll(() => held.requests).toBe(1);

    const second = (
      await desks.send("lead", {
        content: "two",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await expect
      .poll(() => watch.queue())
      .toMatchObject([
        { submissionId: second.submissionId, text: "two", data: { from } },
      ]);
    held.release();
    await watch.settled(second.submissionId);

    expect((await watch.settled(first.submissionId)).status).toBe("done");
    expect(watch.answers()).toEqual(["Partial Echo: one", "Echo: two"]);
    expect(watch.queue()).toEqual([]);
  });

  it("continues an answer that a restart interrupted", async () => {
    const before = newDesks();
    const watchBefore = await watchDesk(before);
    holdNext = true;
    const { submissionId } = (
      await before.send("lead", {
        content: "one",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await expect.poll(() => watchBefore.streamed()).toBe("Partial ");

    await Promise.all(services.splice(0).map((service) => service.close()));
    await Promise.all(storages.splice(0).map((storage) => storage.close()));
    const after = newDesks();
    await services[0]?.resumeInterrupted();
    const watch = await watchDesk(after);

    expect((await watch.settled(submissionId)).status).toBe("done");
    expect(
      watch.entries().filter((entry) => entry.kind === "desk.message"),
    ).toHaveLength(1);
    expect(watch.assistantMessages()).toEqual([
      { text: "Partial ", stopReason: "aborted" },
      { text: "Echo: one", stopReason: "stop" },
    ]);
  });

  it("answers a queued message after a failed answer", async () => {
    const desks = newDesks();
    const watch = await watchDesk(desks);
    failNext = true;
    const first = (
      await desks.send("lead", {
        content: "one",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await expect.poll(() => held.requests).toBe(1);
    const second = (
      await desks.send("lead", {
        content: "two",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await expect.poll(() => watch.queue()).toHaveLength(1);

    held.release();

    expect((await watch.settled(first.submissionId)).status).toBe("unanswered");
    expect((await watch.settled(second.submissionId)).status).toBe("done");
    expect(watch.answers()).toEqual(["Echo: two"]);
  });

  it("returns the first submission for a repeated request ID", async () => {
    const desks = newDesks();
    const watch = await watchDesk(desks);
    const message = { content: "once", requestId: nextRequestId(), from };

    const first = (await desks.send("lead", message))._unsafeUnwrap();
    const again = (await desks.send("lead", message))._unsafeUnwrap();
    await watch.settled(first.submissionId);

    expect(again).toEqual(first);
    expect(
      watch.entries().filter((entry) => entry.kind === "desk.message"),
    ).toHaveLength(1);
  });

  it("stops an answer and withdraws the queued messages", async () => {
    const desks = newDesks();
    const watch = await watchDesk(desks);
    holdNext = true;
    const first = (
      await desks.send("lead", {
        content: "one",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await expect.poll(() => held.requests).toBe(1);
    const second = (
      await desks.send("lead", {
        content: "two",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    await expect.poll(() => watch.queue()).toHaveLength(1);
    await expect.poll(() => watch.streamed()).toBe("Partial ");

    const withdrawn = (await desks.stop("lead"))._unsafeUnwrap();
    expect(withdrawn).toMatchObject([
      { submissionId: second.submissionId, text: "two", data: { from } },
    ]);

    expect((await watch.settled(second.submissionId)).status).toBe(
      "unanswered",
    );
    await watch.settled(first.submissionId);
    await expect.poll(() => watch.queue()).toEqual([]);
    const stopped = watch
      .assistantMessages()
      .find((message) => message.stopReason === "aborted");
    expect(stopped?.text).toBe("Partial ");

    const third = (
      await desks.send("lead", {
        content: "three",
        requestId: nextRequestId(),
        from,
      })
    )._unsafeUnwrap();
    expect((await watch.settled(third.submissionId)).status).toBe("done");
    expect(watch.answers().at(-1)).toBe("Echo: three");
  });
});

type DeskWatch = {
  settled: (id: SubmissionId | number) => Promise<SubmissionRecord>;
  entries: () => EntryRecord[];
  answers: () => string[];
  assistantMessages: () => { text: string; stopReason: string }[];
  queue: () => DeskQueuedMessage[] | undefined;
  /** The text streamed so far of the answer being written. */
  streamed: () => string;
};

async function watchDesk(desks: DeskService): Promise<DeskWatch> {
  const controller = new AbortController();
  const stream = (
    await desks.events("lead", controller.signal)
  )._unsafeUnwrap();
  const submissions = new Map<number, SubmissionRecord>();
  const entries: EntryRecord[] = [];
  let queue: DeskQueuedMessage[] | undefined;
  let streamed = "";
  let changed = () => {};
  void (async () => {
    for await (const batch of stream) {
      for (const event of batch) {
        if (event.type === "snapshot") entries.push(...event.entries);
        if (event.type === "entry_appended") entries.push(event.entry);
        if (event.type === "message_end") entries.push(event.entry);
        if (event.type === "submission") {
          submissions.set(event.record.id, event.record);
        }
        if (event.type === "queue") queue = event.items;
        if (event.type === "message_start") {
          const { message } = event;
          streamed =
            message.role === "assistant"
              ? message.content
                  .flatMap((block) =>
                    block.type === "text" ? [block.text] : [],
                  )
                  .join("")
              : "";
        }
        if (event.type === "message_update") {
          for (const change of event.changes) {
            if (change.type === "text_delta") streamed += change.delta;
            if (change.type === "text_start" && change.block.type === "text") {
              streamed += change.block.text;
            }
          }
        }
      }
      changed();
    }
  })();
  const assistantMessages = () =>
    entries.flatMap((entry) =>
      (entry.model ?? []).flatMap((message) =>
        message.role === "assistant"
          ? [
              {
                text: message.content
                  .flatMap((block) =>
                    block.type === "text" ? [block.text] : [],
                  )
                  .join(""),
                stopReason: message.stopReason,
              },
            ]
          : [],
      ),
    );
  return {
    async settled(id) {
      for (;;) {
        const record = submissions.get(id);
        if (record?.status === "done" || record?.status === "unanswered") {
          return record;
        }
        await new Promise<void>((resolve) => {
          changed = resolve;
        });
      }
    },
    entries: () => entries,
    answers: () =>
      assistantMessages()
        .filter((message) => message.stopReason === "stop")
        .map((message) => message.text),
    assistantMessages,
    queue: () => queue,
    streamed: () => streamed,
  };
}
