import { eq, isNotNull } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import { newAgentProcess } from "@/server/testAgents";
import {
  chatMessages,
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const ann = { type: "user", userId: "user-ann", name: "Ann" } as const;
const bob = { type: "user", userId: "user-bob", name: "Bob" } as const;

const trigger = {
  type: "trigger",
  triggerId: "00000000-0000-4000-8000-0000000000aa",
  name: "daily-ci",
} as const;

describe("MessageLogService", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  const held = { requests: 0, release: () => {} };

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        const asked = lastUserText(body);
        const answersTool = chatMessages(body).at(-1)?.role === "tool";
        if (asked.startsWith("tool") && !answersTool) {
          return {
            toolCalls: [{ name: "bash", arguments: { command: "echo hi" } }],
          };
        }
        if (asked.startsWith("hold")) {
          return (async function* () {
            yield "Partial ";
            held.requests++;
            await new Promise<void>((resolve) => {
              held.release = resolve;
            });
            yield "rest";
          })();
        }
        return `Re: ${asked}`;
      },
    });
    await useEndpointAsMediumTier(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    held.release();
    held.requests = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(isNotNull(agentTable.id));
  });

  afterAll(async () => {
    await endpoint.close();
  });

  function newProcess(): Cradle {
    const process = newAgentProcess(getContainer().cradle);
    processes.push(process);
    return process.cradle;
  }

  async function ask(
    cradle: Cradle,
    agentId: string,
    content: string,
    sender: typeof ann | typeof bob | typeof trigger = ann,
    attachmentIds: string[] = [],
  ) {
    const controller = new AbortController();
    const stream = (
      await cradle.desks.events(agentId, controller.signal)
    )._unsafeUnwrap();
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${content}`,
        from: sender,
        attachmentIds,
      })
    )._unsafeUnwrap();
    for await (const batch of stream) {
      const settled = batch.some(
        (event) =>
          event.type === "submission" &&
          event.record.id === sent.submissionId &&
          ["done", "unanswered"].includes(event.record.status),
      );
      if (settled) {
        controller.abort();
        return;
      }
    }
  }

  async function twoAgents(cradle: Cradle) {
    const web = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    const reviewer = (
      await cradle.agents.create({
        name: "Reviewer",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    return { web, reviewer };
  }

  it("lists messages and answers of all desks, newest first", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    await ask(cradle, web.id, "fix the build");
    await ask(cradle, reviewer.id, "review it", bob);

    const log = await cradle.messageLog.list({ limit: 50 });

    expect(
      log.entries.map((entry) => ({
        from: entry.from.name,
        to: entry.to.name,
        text: entry.text,
      })),
    ).toEqual([
      { from: "Reviewer", to: "Bob", text: "Re: review it" },
      { from: "Bob", to: "Reviewer", text: "review it" },
      { from: "Web Dev", to: "Ann", text: "Re: fix the build" },
      { from: "Ann", to: "Web Dev", text: "fix the build" },
    ]);
    expect(log.entries[1]).toMatchObject({
      from: { type: "user", id: "user-bob" },
      to: { type: "agent", id: reviewer.id },
      agentId: reviewer.id,
    });
    expect(log.next).toBeNull();
  });

  it("reads the time of the latest message to people as stored, in any server time zone", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    const posted = (
      await cradle.peopleMessages.post(web.id, {
        text: "Done.",
        quotes: [],
        requestId: "tz",
      })
    )._unsafeUnwrap();
    await ask(cradle, reviewer.id, "only plain text, no message to people");
    const zone = process.env["TZ"];
    process.env["TZ"] = "America/New_York";
    try {
      const latest = await cradle.peopleMessages.latest();

      expect(latest.map((item) => item.agentId)).toEqual([web.id]);
      expect(latest[0]?.at.getTime()).toBe(posted.sentAt.getTime());
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });

  it("lists messages to people from the agent to People", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    await cradle.peopleMessages.post(web.id, {
      text: "The build is fixed.",
      quotes: [],
      requestId: "r1",
    });
    await cradle.peopleMessages.post(reviewer.id, {
      text: "Reviewed.",
      quotes: [],
      requestId: "r2",
    });

    const all = await cradle.messageLog.list({ limit: 50 });
    const filtered = await cradle.messageLog.list({
      agentId: web.id,
      limit: 50,
    });

    expect(
      all.entries.map((entry) => [entry.from.name, entry.to.type, entry.text]),
    ).toEqual([
      ["Reviewer", "people", "Reviewed."],
      ["Web Dev", "people", "The build is fixed."],
    ]);
    expect(filtered.entries.map((entry) => entry.text)).toEqual([
      "The build is fixed.",
    ]);
  });

  it("keeps a message to people with a NUL and shows what it quotes", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);
    await ask(cradle, web.id, "fix the build");
    const [asked] = await cradle.database
      .select()
      .from(deskMessageTable)
      .where(eq(deskMessageTable.recipientAgentId, web.id));
    await cradle.peopleMessages.post(web.id, {
      text: "done\u0000here",
      quotes: [asked?.id ?? 0],
      requestId: "nul",
    });

    const log = await cradle.messageLog.list({ limit: 50 });
    const posted = log.entries.find((entry) => entry.to.type === "people");

    expect(posted?.text).toBe("done\u0000here");
    expect(
      posted?.quotes.map((quote) => [quote.from.name, quote.text]),
    ).toEqual([["Ann", "fix the build"]]);
  });

  it("posts a message to people that quotes a desk message with a NUL", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);
    await ask(cradle, web.id, "c\u0000d");
    const [asked] = await cradle.database
      .select()
      .from(deskMessageTable)
      .where(eq(deskMessageTable.recipientAgentId, web.id));

    const posted = await cradle.peopleMessages.post(web.id, {
      text: "quoting it",
      quotes: [asked?.id ?? 0],
      requestId: "quote-nul",
    });
    const log = await cradle.messageLog.list({ limit: 50 });

    expect(posted._unsafeUnwrap().quotes.map((quote) => quote.text)).toEqual([
      "c\u0000d",
    ]);
    expect(
      log.entries
        .find((entry) => entry.to.type === "people")
        ?.quotes.map((quote) => quote.text),
    ).toEqual(["c\u0000d"]);
  });

  it("shows a trigger as the sender of its messages", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);
    await ask(cradle, web.id, "check CI", trigger);

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(log.entries[1]).toMatchObject({
      from: { type: "trigger", id: trigger.triggerId, name: "daily-ci" },
      to: { type: "agent", id: web.id },
    });
    expect(log.entries[0]?.to).toMatchObject({ type: "trigger" });
  });

  it("lists the files attached to a message", async () => {
    const cradle = newProcess();
    await cradle.database
      .insert(userTable)
      .values({
        id: ann.userId,
        name: ann.name,
        email: "ann@example.com",
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
    const { web } = await twoAgents(cradle);
    const file = (
      await cradle.attachments.upload(ann.userId, new File(["x"], "log.txt"))
    )._unsafeUnwrap();
    await ask(cradle, web.id, "see the log", ann, [file.id]);

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(log.entries[1]).toMatchObject({
      text: "see the log",
      attachments: [file],
    });
    expect(log.entries[0]?.attachments).toBeUndefined();
  });

  it("leaves out steps that only call tools", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);

    await ask(cradle, web.id, "tool call");

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(log.entries.map((entry) => entry.text)).toEqual([
      "Re: tool call",
      "tool call",
    ]);
  });

  it("credits each answer to the sender of the message before it", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);

    await ask(cradle, web.id, "from ann", ann);
    await ask(cradle, web.id, "from bob", bob);

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(
      log.entries.map((entry) => [entry.from.name, entry.to.name, entry.text]),
    ).toEqual([
      ["Web Dev", "Bob", "Re: from bob"],
      ["Bob", "Web Dev", "from bob"],
      ["Web Dev", "Ann", "Re: from ann"],
      ["Ann", "Web Dev", "from ann"],
    ]);
  });

  it("leaves out a stopped answer", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);
    const asking = ask(cradle, web.id, "hold on");
    await expect.poll(() => held.requests).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));

    (await cradle.desks.stop(web.id))._unsafeUnwrap();
    await asking;

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(log.entries.map((entry) => entry.text)).toEqual(["hold on"]);
  });

  it("keeps messages with a NUL or a text that looks like one", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);

    await ask(cradle, web.id, String.raw`a \u0000 b`);
    await ask(cradle, web.id, "c\u0000d");

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(log.entries.map((entry) => entry.text)).toEqual([
      "Re: cd",
      "cd",
      String.raw`Re: a \u0000 b`,
      String.raw`a \u0000 b`,
    ]);
  });

  it("filters by agent and pages", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    await ask(cradle, web.id, "one");
    await ask(cradle, web.id, "two");
    await ask(cradle, reviewer.id, "other");

    const first = await cradle.messageLog.list({ agentId: web.id, limit: 3 });
    const second = await cradle.messageLog.list({
      agentId: web.id,
      limit: 3,
      before: first.next ?? undefined,
    });

    expect(first.entries.map((entry) => entry.text)).toEqual([
      "Re: two",
      "two",
      "Re: one",
    ]);
    expect(second.entries.map((entry) => entry.text)).toEqual(["one"]);
    const garbage = await cradle.messageLog.list({
      agentId: web.id,
      limit: 3,
      before: "foo 1|x|1",
    });
    expect(garbage.entries).toEqual(first.entries);
    expect(second.next).toBeNull();
  });

  it("shows an agent's current name", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);
    await ask(cradle, web.id, "hello");

    (await cradle.agents.update(web.id, { name: "Frontend" }))._unsafeUnwrap();

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(log.entries.map((entry) => entry.from.name)).toEqual([
      "Frontend",
      "Ann",
    ]);
  });
  it("logs messages between agents and filters them by either agent", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    await ask(cradle, web.id, "start");
    const fromReviewer = {
      type: "agent",
      agentId: reviewer.id,
      slug: reviewer.slug,
      name: reviewer.name,
    } as const;
    const controller = new AbortController();
    const stream = (
      await cradle.desks.events(web.id, controller.signal)
    )._unsafeUnwrap();
    const sent = (
      await cradle.desks.send(web.id, {
        content: "please fix",
        requestId: "agent-message",
        from: fromReviewer,
      })
    )._unsafeUnwrap();
    for await (const batch of stream) {
      if (
        batch.some(
          (event) =>
            event.type === "submission" &&
            event.record.id === sent.submissionId &&
            event.record.status === "done",
        )
      ) {
        controller.abort();
      }
    }

    const rows = async (agentId: string) =>
      (await cradle.messageLog.list({ agentId, limit: 50 })).entries.map(
        (entry) => [entry.from.name, entry.to.name, entry.text],
      );

    expect(await rows(reviewer.id)).toEqual([
      ["Web Dev", "Reviewer", "Re: please fix"],
      ["Reviewer", "Web Dev", "please fix"],
    ]);
    expect(await rows(web.id)).toEqual([
      ["Web Dev", "Reviewer", "Re: please fix"],
      ["Reviewer", "Web Dev", "please fix"],
      ["Web Dev", "Ann", "Re: start"],
      ["Ann", "Web Dev", "start"],
    ]);
    const firstPage = await cradle.messageLog.list({
      agentId: reviewer.id,
      limit: 1,
    });
    const secondPage = await cradle.messageLog.list({
      agentId: reviewer.id,
      limit: 1,
      before: firstPage.next ?? undefined,
    });
    expect(secondPage.entries.map((entry) => entry.text)).toEqual([
      "please fix",
    ]);
  });
});
