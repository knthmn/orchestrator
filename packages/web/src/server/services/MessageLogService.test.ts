import { eq, isNotNull } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import type { DeskMessageSender } from "@/definitions/desk.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { newAgentProcess } from "@/server/testAgents";
import {
  chatMessages,
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsPool,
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
        if (asked.startsWith("quiet")) return " (no content)\n";
        if (asked.startsWith("mention")) return "Got (no content) back";
        return `Re: ${asked}`;
      },
    });
    await useEndpointAsPool(getContainer().cradle, endpoint);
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
    sender: DeskMessageSender = ann,
    attachmentIds: string[] = [],
  ) {
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${encodeURIComponent(content)}`,
        from: sender,
        attachmentIds,
      })
    )._unsafeUnwrap();
    (await cradle.desks.settled(agentId, sent.submissionId))._unsafeUnwrap();
  }

  async function twoAgents(cradle: Cradle) {
    const web = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const reviewer = (
      await cradle.agents.create({
        name: "Reviewer",
        role: "",
        instructions: "",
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

  it("filters integrations without losing their external identity", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);
    await ask(cradle, web.id, "external request", {
      type: "external",
      integrationId: "github-1",
      triggerId: "trigger-1",
      kind: "github",
      externalUser: { id: "42", displayName: "Sam" },
      objectRef: "owner/repo#1",
      eventKind: "issue_comment",
    });
    const log = await cradle.messageLog.list({
      senderKinds: ["external"],
      limit: 50,
    });
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]?.from).toMatchObject({
      type: "external",
      id: "42",
      name: "Sam",
      integration: "github",
      known: false,
    });
    expect(
      (await cradle.messageLog.list({ senderKinds: ["user"], limit: 50 }))
        .entries,
    ).toEqual([]);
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

  it("leaves out an answer that is only the empty-answer placeholder", async () => {
    const cradle = newProcess();
    const { web } = await twoAgents(cradle);

    await ask(cradle, web.id, "quiet please");
    await ask(cradle, web.id, "mention it");

    const log = await cradle.messageLog.list({ limit: 50 });
    expect(log.entries.map((entry) => entry.text)).toEqual([
      "Got (no content) back",
      "mention it",
      "quiet please",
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

  it("combines sender, text, dates and multiple agents before paging", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    await ask(cradle, web.id, "needle %_ one");
    await ask(cradle, reviewer.id, "needle %_ two", trigger);
    await ask(cradle, web.id, "different");

    const filters = {
      agentIds: [web.id, reviewer.id],
      search: "NEEDLE %_",
      from: new Date(Date.now() - 60_000),
      to: new Date(Date.now() + 60_000),
      limit: 1,
    };
    const first = await cradle.messageLog.list(filters);
    const second = await cradle.messageLog.list({
      ...filters,
      before: first.next ?? undefined,
    });
    expect(first.entries.map((entry) => entry.text)).toEqual([
      "Re: needle %_ two",
    ]);
    expect(second.entries.map((entry) => entry.text)).toEqual([
      "needle %_ two",
    ]);
    expect(
      (
        await cradle.messageLog.list({ ...filters, senderKinds: ["user"] })
      ).entries.map((entry) => entry.text),
    ).toEqual(["needle %_ one"]);
    expect(
      (
        await cradle.messageLog.list({
          ...filters,
          senderKinds: ["user", "trigger"],
          limit: 50,
        })
      ).entries.map((entry) => entry.text),
    ).toEqual(["needle %_ two", "needle %_ one"]);
    expect(
      (
        await cradle.messageLog.list({ ...filters, senderKinds: ["trigger"] })
      ).entries.map((entry) => entry.text),
    ).toEqual(["needle %_ two"]);
    expect(
      (await cradle.messageLog.list({ ...filters, to: new Date(0) })).entries,
    ).toEqual([]);
    expect(
      (await cradle.messageLog.list({ ...filters, search: "Ann" })).entries,
    ).toEqual([]);
  });

  it("includes descendant scopes and agents on either side of a message", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    const root = await cradle.scopes.root();
    const parent = (
      await cradle.scopes.create({ parentId: root.id, name: "Log parent" })
    )._unsafeUnwrap();
    const child = (
      await cradle.scopes.create({ parentId: parent.id, name: "Log child" })
    )._unsafeUnwrap();
    await cradle.database
      .update(agentTable)
      .set({ scopeId: child.id })
      .where(eq(agentTable.id, reviewer.id));
    await ask(cradle, web.id, "outside");
    const sent = (
      await cradle.desks.send(web.id, {
        content: "scoped request",
        requestId: "scoped-request",
        from: { type: "agent", agentId: reviewer.id, name: reviewer.name },
      })
    )._unsafeUnwrap();
    (await cradle.desks.settled(web.id, sent.submissionId))._unsafeUnwrap();
    const log = await cradle.messageLog.list({
      scopeIds: [parent.id],
      limit: 50,
    });
    expect(log.entries.map((entry) => entry.text)).toEqual([
      "Re: scoped request",
      "scoped request",
    ]);
    expect(
      (
        await cradle.messageLog.list({
          scopeIds: [parent.id],
          agentIds: [reviewer.id],
          limit: 50,
        })
      ).entries,
    ).toEqual(log.entries);
    expect(
      (
        await cradle.messageLog.list({
          scopeIds: [parent.id],
          senderKinds: ["user"],
          limit: 50,
        })
      ).entries,
    ).toEqual([]);
  });

  it("combines several scopes", async () => {
    const cradle = newProcess();
    const { web, reviewer } = await twoAgents(cradle);
    const root = await cradle.scopes.root();
    const [left, right, other] = await Promise.all(
      ["Log left", "Log right", "Log other"].map(async (name) =>
        (
          await cradle.scopes.create({ parentId: root.id, name })
        )._unsafeUnwrap(),
      ),
    );
    if (!left || !right || !other) throw new Error("scopes missing");
    const third = (
      await cradle.agents.create({ name: "Third", role: "", instructions: "" })
    )._unsafeUnwrap();
    for (const [agent, scope] of [
      [web, left],
      [reviewer, right],
      [third, other],
    ] as const)
      await cradle.database
        .update(agentTable)
        .set({ scopeId: scope.id })
        .where(eq(agentTable.id, agent.id));
    await ask(cradle, web.id, "left");
    await ask(cradle, reviewer.id, "right");
    await ask(cradle, third.id, "other");
    const log = await cradle.messageLog.list({
      scopeIds: [left.id, right.id],
      limit: 50,
    });
    expect(
      log.entries
        .map((entry) => entry.text)
        .filter((text) => !text.startsWith("Re:")),
    ).toEqual(["right", "left"]);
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
      name: reviewer.name,
    } as const;
    const sent = (
      await cradle.desks.send(web.id, {
        content: "please fix",
        requestId: "agent-message",
        from: fromReviewer,
      })
    )._unsafeUnwrap();
    (await cradle.desks.settled(web.id, sent.submissionId))._unsafeUnwrap();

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
