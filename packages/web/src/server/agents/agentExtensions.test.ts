import type { SubmissionRecord } from "@earendil-works/pi-durable";
import { eq, isNotNull } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import { formatMessageId } from "@/definitions/desk.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import { newAgentProcess } from "@/server/testAgents";
import {
  type FakeEndpoint,
  chatMessages,
  type FakeToolCall,
  lastToolResult,
  lastUserMessage,
  maskMessage,
  lastUserText,
  startFakeEndpoint,
  systemText,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;

const script = new Map<string, FakeToolCall[]>();

describe("agent tools", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  const toolResults: string[] = [];

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        const answersTool = chatMessages(body).at(-1)?.role === "tool";
        const result = answersTool ? lastToolResult(body) : undefined;
        const asked = lastUserText(body);
        const calls = script.get(asked);
        if (calls !== undefined && result === undefined) {
          return { toolCalls: calls };
        }
        if (result !== undefined) toolResults.push(result);
        return `Done: ${asked}`;
      },
    });
    await useEndpointAsMediumTier(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    script.clear();
    toolResults.length = 0;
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

  async function ask(cradle: Cradle, agentId: string, content: string) {
    const controller = new AbortController();
    const stream = (
      await cradle.desks.events(agentId, controller.signal)
    )._unsafeUnwrap();
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${content}`,
        from,
      })
    )._unsafeUnwrap();
    for await (const batch of stream) {
      const settled = batch.find(
        (event): event is { type: "submission"; record: SubmissionRecord } =>
          event.type === "submission" &&
          event.record.id === sent.submissionId &&
          (event.record.status === "done" ||
            event.record.status === "unanswered"),
      );
      if (settled !== undefined) {
        controller.abort();
        return settled.record;
      }
    }
    throw new Error("The event stream ended");
  }

  const offeredTools = (body: unknown) =>
    ((body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
      (tool) => tool.function.name,
    );

  it("tells an agent who it is and offers it no lead tools", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "Builds the web app",
        instructions: "Run the tests.",
        tier: "medium",
      })
    )._unsafeUnwrap();

    await ask(cradle, agent.id, "hello");

    const prompt = systemText(endpoint.bodies.at(-1));
    expect(prompt).toContain("You are Web Dev (@web-dev), Builds the web app.");
    expect(prompt).toContain("Run the tests.");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("create_agent");
  });

  it("refuses a blank name and a role of more than one line", async () => {
    const cradle = newProcess();
    const lead = await cradle.agents.lead();
    script.set("blank", [
      {
        name: "create_agent",
        arguments: { name: "   ", role: "", instructions: "", tier: "small" },
      },
    ]);
    script.set("two lines", [
      { name: "update_agent", arguments: { agent: "lead", role: "a\nb" } },
    ]);

    await ask(cradle, lead.id, "blank");
    await ask(cradle, lead.id, "two lines");

    expect(toolResults.map((result) => result.split(":")[0])).toEqual([
      "Invalid arguments",
      "Invalid arguments",
    ]);
    expect((await cradle.agents.listAll()).map((agent) => agent.slug)).toEqual([
      "lead",
    ]);
    expect((await cradle.agents.lead()).role).toBe(lead.role);
  });

  it("lets the lead create, update, archive and revive agents", async () => {
    const cradle = newProcess();
    const lead = await cradle.agents.lead();
    script.set("hire", [
      {
        name: "create_agent",
        arguments: {
          name: "Reviewer",
          role: "Reviews code",
          instructions: "Be strict.",
          tier: "small",
        },
      },
    ]);
    script.set("rename", [
      {
        name: "update_agent",
        arguments: { agent: "reviewer", name: "Code Reviewer" },
      },
    ]);
    script.set("pause", [
      { name: "archive_agent", arguments: { agent: "reviewer" } },
    ]);
    script.set("resume", [
      { name: "revive_agent", arguments: { agent: "reviewer" } },
    ]);
    script.set("retire yourself", [
      { name: "archive_agent", arguments: { agent: "lead" } },
    ]);

    await ask(cradle, lead.id, "hire");
    const created = (await cradle.agents.getBySlug("reviewer"))._unsafeUnwrap();
    expect(created).toMatchObject({
      name: "Reviewer",
      role: "Reviews code",
      instructions: "Be strict.",
      tier: "small",
    });
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining([
        "list_agents",
        "create_agent",
        "update_agent",
        "archive_agent",
        "revive_agent",
      ]),
    );

    await ask(cradle, lead.id, "rename");
    expect((await cradle.agents.get(created.id))._unsafeUnwrap().name).toBe(
      "Code Reviewer",
    );

    await ask(cradle, lead.id, "pause");
    expect(
      (await cradle.agents.get(created.id))._unsafeUnwrap().archivedAt,
    ).not.toBeNull();

    await ask(cradle, lead.id, "resume");
    expect(
      (await cradle.agents.get(created.id))._unsafeUnwrap().archivedAt,
    ).toBeNull();

    await ask(cradle, lead.id, "retire yourself");
    expect(toolResults.at(-1)).toBe("The lead cannot be archived.");
  });
  it("keeps the lead to its scope and the scopes below", async () => {
    const cradle = newProcess();
    const lead = await cradle.agents.lead();
    const root = await cradle.scopes.root();
    const team = (
      await cradle.scopes.create({ parentId: root.id, name: "Team A" })
    )._unsafeUnwrap();
    const outsider = await newAgent(cradle, "Outsider");
    const hire = (name: string, scope?: string) => [
      {
        name: "create_agent",
        arguments: {
          name,
          role: "",
          instructions: "",
          tier: "medium",
          ...(scope === undefined ? {} : { scope }),
        },
      },
    ];
    script.set("scopes", [{ name: "list_scopes", arguments: {} }]);
    script.set("hire in team", hire("Team Dev", "team-a"));
    script.set("hire nowhere", hire("Lost", "nowhere"));
    script.set("hire in root", hire("Root Dev", "organization"));
    script.set("hire here", hire("Local Dev"));
    script.set("archive outsider", [
      { name: "archive_agent", arguments: { agent: "outsider" } },
    ]);
    script.set("rename team dev", [
      { name: "update_agent", arguments: { agent: "team-dev", role: "Web" } },
    ]);

    await ask(cradle, lead.id, "scopes");
    expect(JSON.parse(toolResults.at(-1) ?? "[]")).toEqual(
      expect.arrayContaining([
        { slug: "organization", name: "Organization", yours: true },
        { slug: "team-a", name: "Team A", parent: "organization" },
      ]),
    );
    await ask(cradle, lead.id, "hire in team");
    expect(
      (await cradle.agents.getBySlug("team-dev"))._unsafeUnwrap().scopeId,
    ).toBe(team.id);
    expect(JSON.parse(toolResults.at(-1) ?? "{}")).toMatchObject({
      scope: "team-a",
    });
    await ask(cradle, lead.id, "hire nowhere");
    expect(toolResults.at(-1)).toBe(
      "No scope has that slug. Use list_scopes to see the slugs.",
    );

    await cradle.database
      .update(agentTable)
      .set({ scopeId: team.id })
      .where(eq(agentTable.id, lead.id));
    const outside =
      "You can manage agents only in your scope or below. Use list_scopes to see them.";

    await ask(cradle, lead.id, "hire in root");
    expect(toolResults.at(-1)).toBe(outside);
    await ask(cradle, lead.id, "archive outsider");
    expect(toolResults.at(-1)).toBe(outside);
    expect(
      (await cradle.agents.get(outsider.id))._unsafeUnwrap().archivedAt,
    ).toBeNull();
    await ask(cradle, lead.id, "rename team dev");
    expect(
      (await cradle.agents.getBySlug("team-dev"))._unsafeUnwrap().role,
    ).toBe("Web");
    await ask(cradle, lead.id, "hire here");
    expect(
      (await cradle.agents.getBySlug("local-dev"))._unsafeUnwrap().scopeId,
    ).toBe(team.id);
  });

  async function newAgent(cradle: Cradle, name: string, role = "") {
    return (
      await cradle.agents.create({
        name,
        role,
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
  }

  const userMessages = () => endpoint.bodies.map(lastUserMessage);

  it("lets agents message each other and reply", async () => {
    const cradle = newProcess();
    const alice = await newAgent(cradle, "Alice", "Plans work");
    await newAgent(cradle, "Bob", "Reviews code");
    script.set("ask bob", [
      { name: "send_message", arguments: { to: "bob", text: "please review" } },
    ]);
    script.set("please review", [
      { name: "send_message", arguments: { to: "alice", text: "looks good" } },
    ]);

    await ask(cradle, alice.id, "ask bob");

    await expect
      .poll(() => userMessages().map(maskMessage))
      .toContain(
        "[message mN from Bob (@bob), Reviews code]\n<<<mN TAG\nlooks good\nmN TAG>>>",
      );
    expect(userMessages().map(maskMessage)).toContain(
      "[message mN from Alice (@alice), Plans work]\n<<<mN TAG\nplease review\nmN TAG>>>",
    );
    expect(toolResults.map(maskMessage)).toContain(
      "Sent mN to Bob (@bob). A reply, if any, arrives on your desk as a new message.",
    );
    const log = await cradle.messageLog.list({ agentId: alice.id, limit: 50 });
    expect(
      log.entries
        .filter(
          (entry) => entry.from.type === "agent" && entry.to.type === "agent",
        )
        .map((entry) => [entry.from.name, entry.to.name, entry.text]),
    ).toEqual(
      expect.arrayContaining([
        ["Bob", "Alice", "looks good"],
        ["Alice", "Bob", "please review"],
      ]),
    );
  });

  it("forwards quoted messages and refuses quotes the sender cannot read", async () => {
    const cradle = newProcess();
    const alice = await newAgent(cradle, "Alice");
    const bob = await newAgent(cradle, "Bob");
    await ask(cradle, bob.id, "secret plan");
    await ask(cradle, alice.id, "the spec");
    const idOf = async (agentId: string, content: string) => {
      const [row] = await cradle.database
        .select({ id: deskMessageTable.id })
        .from(deskMessageTable)
        .where(eq(deskMessageTable.requestId, `${agentId}-${content}`));
      return formatMessageId(row?.id ?? 0);
    };
    const spec = await idOf(alice.id, "the spec");
    const plan = await idOf(bob.id, "secret plan");
    script.set("forward", [
      {
        name: "send_message",
        arguments: { to: "bob", text: "see the spec", quote: [spec] },
      },
    ]);
    script.set("peek", [
      {
        name: "send_message",
        arguments: { to: "bob", text: "hi", quote: [plan] },
      },
    ]);

    await ask(cradle, alice.id, "forward");
    await ask(cradle, alice.id, "peek");

    await expect
      .poll(() =>
        userMessages()
          .map(maskMessage)
          .find((text) => text.includes("see the spec")),
      )
      .toMatch(
        /^\[message mN from Alice \(@alice\)\]\n<<<mN TAG\nsee the spec\nmN TAG>>>\n\[quoted message mN from Ann, \S+\]\n<<<mN TAG\nthe spec\nmN TAG>>>$/,
      );
    const log = await cradle.messageLog.list({ agentId: bob.id, limit: 50 });
    expect(
      log.entries.find((entry) => entry.text === "see the spec"),
    ).toMatchObject({
      quotes: [
        { id: spec, from: { type: "user", name: "Ann" }, text: "the spec" },
      ],
    });
    expect(toolResults.at(-1)).toBe(
      `${plan}: no such message, or you cannot read it. You can quote messages you sent or received and the messages quoted in them.`,
    );
  });

  it("refuses messages to unknown or archived agents and to yourself", async () => {
    const cradle = newProcess();
    const alice = await newAgent(cradle, "Alice");
    const bob = await newAgent(cradle, "Bob");
    (await cradle.agents.archive(bob.id))._unsafeUnwrap();
    script.set("to nobody", [
      { name: "send_message", arguments: { to: "nobody", text: "hi" } },
    ]);
    script.set("to bob", [
      { name: "send_message", arguments: { to: "bob", text: "hi" } },
    ]);
    script.set("to me", [
      { name: "send_message", arguments: { to: "alice", text: "hi" } },
    ]);
    script.set("blank", [
      { name: "send_message", arguments: { to: "lead", text: "   " } },
    ]);

    await ask(cradle, alice.id, "to nobody");
    await ask(cradle, alice.id, "to bob");
    await ask(cradle, alice.id, "to me");
    await ask(cradle, alice.id, "blank");

    expect(toolResults).toEqual([
      "No agent has that slug. Use list_agents to see the slugs.",
      "That agent is archived and cannot get messages. The lead can revive it.",
      "You cannot send a message to yourself.",
      "The message is empty.",
    ]);
    const log = await cradle.messageLog.list({ agentId: bob.id, limit: 50 });
    expect(log.entries).toEqual([]);
  });

  it("lets every agent list the agents it can message", async () => {
    const cradle = newProcess();
    await cradle.agents.lead();
    const alice = await newAgent(cradle, "Alice", "Plans work");
    script.set("who", [{ name: "list_agents", arguments: {} }]);

    await ask(cradle, alice.id, "who");

    const listed = JSON.parse(toolResults[0] ?? "[]") as Record<
      string,
      unknown
    >[];
    expect(listed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slug: "lead", lead: true }),
        expect.objectContaining({
          slug: "alice",
          name: "Alice",
          role: "Plans work",
          scope: "organization",
          you: true,
        }),
      ]),
    );
    expect(systemText(endpoint.bodies.at(-1))).toContain("send_message");
  });
});
