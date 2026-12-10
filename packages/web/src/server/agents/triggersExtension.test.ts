import { randomUUID } from "node:crypto";

import { isNotNull } from "drizzle-orm";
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
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookRequestTable } from "@/server/database/webhook.schema";
import { scheduleRunKey } from "@/server/services/TriggerService";
import { newAgentProcess } from "@/server/testAgents";
import {
  chatMessages,
  type FakeEndpoint,
  type FakeToolCall,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  systemText,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;

const script = new Map<string, FakeToolCall[]>();

describe("trigger tools", () => {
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
    const { database } = getContainer().cradle;
    await database.delete(triggerTable).where(isNotNull(triggerTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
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
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${content}`,
        from,
      })
    )._unsafeUnwrap();
    return (
      await cradle.desks.settled(agentId, sent.submissionId)
    )._unsafeUnwrap();
  }

  it("lets an agent set a reminder for itself, list, test and delete its triggers", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();

    script.set("remind", [
      {
        name: "create_trigger",
        arguments: {
          name: "check-ci",
          in_minutes: 30,
          message: "Check the CI of PR 12",
        },
      },
    ]);
    const before = Date.now();
    await ask(cradle, agent.id, "remind");
    expect(systemText(endpoint.bodies.at(-1))).toContain("## Triggers");
    const created = (
      await cradle.triggers.getByName("check-ci")
    )._unsafeUnwrap();
    expect(created.targets.map((target) => target.id)).toEqual([agent.id]);
    expect(created.createdBy).toEqual({ type: "agent", agentId: agent.id });
    expect(created.nextRunAt?.getTime()).toBeGreaterThanOrEqual(
      before + 29 * 60_000,
    );

    script.set("list", [{ name: "list_triggers", arguments: {} }]);
    await ask(cradle, agent.id, "list");
    expect(toolResults.at(-1)).toContain('"name": "check-ci"');

    script.set("try", [
      {
        name: "test_trigger",
        arguments: {
          name: "check-ci",
          handler:
            "function handle(e, t) { return { messages: [{ text: 'hi ' + t.name }] }; }",
        },
      },
    ]);
    await ask(cradle, agent.id, "try");
    expect(toolResults.at(-1)).toContain("hi check-ci");

    script.set("bad", [
      {
        name: "update_trigger",
        arguments: { name: "check-ci", handler: "function nope( {" },
      },
    ]);
    await ask(cradle, agent.id, "bad");
    expect(toolResults.at(-1)).toContain("The handler does not load");

    script.set("cancel", [
      { name: "delete_trigger", arguments: { name: "check-ci" } },
    ]);
    await ask(cradle, agent.id, "cancel");
    expect((await cradle.triggers.getByName("check-ci")).isErr()).toBe(true);
  });

  it("lets an agent schedule a done one-off trigger again, and explains a name clash", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    script.set("remind", [
      {
        name: "create_trigger",
        arguments: { name: "check-ci", in_minutes: 1, message: "Check CI" },
      },
    ]);
    await ask(cradle, agent.id, "remind");
    const created = (
      await cradle.triggers.getByName("check-ci")
    )._unsafeUnwrap();
    const runAt = created.nextRunAt ?? new Date();
    const ran = await cradle.triggers.fire(
      created,
      {
        type: "schedule",
        time: runAt.toISOString(),
        scheduledFor: runAt.toISOString(),
      },
      scheduleRunKey(runAt),
    );
    expect(ran.status).toBe("delivered");
    await cradle.triggers.advance(created, runAt, runAt);

    script.set("list", [{ name: "list_triggers", arguments: {} }]);
    await ask(cradle, agent.id, "list");
    expect(toolResults.at(-1)).toContain('"done": true');

    script.set("hold", [
      {
        name: "update_trigger",
        arguments: {
          name: "check-ci",
          message: "Check CI twice",
          paused: true,
        },
      },
    ]);
    await ask(cradle, agent.id, "hold");
    expect(toolResults.at(-1)).toContain(
      "Not paused: this one-off trigger is done",
    );
    expect(toolResults.at(-1)).toContain('"done": true');
    const held = (await cradle.triggers.getByName("check-ci"))._unsafeUnwrap();
    expect(held.message).toBe("Check CI twice");
    expect(held.pausedAt).toBeNull();

    script.set("again", [
      {
        name: "create_trigger",
        arguments: { name: "check-ci", in_minutes: 5, message: "Check CI" },
      },
    ]);
    await ask(cradle, agent.id, "again");
    expect(toolResults.at(-1)).toContain(
      "A done one-off trigger already has that name",
    );

    const other = (
      await cradle.agents.create({
        name: "Ops",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    script.set("clash", [
      {
        name: "create_trigger",
        arguments: { name: "check-ci", in_minutes: 5, message: "Mine" },
      },
    ]);
    await ask(cradle, other.id, "clash");
    expect(toolResults.at(-1)).toContain(
      "Another trigger already has that name.",
    );
    expect(toolResults.at(-1)).not.toContain("done");

    script.set("live", [
      {
        name: "create_trigger",
        arguments: { name: "nightly", cron: "0 2 * * *", message: "Build" },
      },
    ]);
    await ask(cradle, agent.id, "live");
    script.set("live again", [
      {
        name: "create_trigger",
        arguments: { name: "nightly", cron: "0 3 * * *", message: "Build" },
      },
    ]);
    await ask(cradle, agent.id, "live again");
    expect(toolResults.at(-1)).toContain(
      "Another trigger already has that name.",
    );

    const before = Date.now();
    script.set("later", [
      {
        name: "update_trigger",
        arguments: { name: "check-ci", in_minutes: 30 },
      },
    ]);
    await ask(cradle, agent.id, "later");
    expect(toolResults.at(-1)).toContain('"done": false');
    const rescheduled = (
      await cradle.triggers.getByName("check-ci")
    )._unsafeUnwrap();
    expect(rescheduled.id).toBe(created.id);
    expect(rescheduled.nextRunAt?.getTime()).toBeGreaterThanOrEqual(
      before + 29 * 60_000,
    );
  });

  it("refuses triggers that do not target the agent", async () => {
    const cradle = newProcess();
    const dev = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    const ops = (
      await cradle.agents.create({
        name: "Ops",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    const opsOnly = (
      await cradle.triggers.create(
        {
          name: "ops-only",
          kind: "schedule",
          webhook: null,
          schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
          targetIds: [ops.id],
          message: "hi",
          handler: null,
          allowedHosts: [],
          secretKeys: [],
        },
        { type: "user", userId: "u", name: "Ann" },
      )
    )._unsafeUnwrap();

    script.set("steal", [
      { name: "delete_trigger", arguments: { name: "ops-only" } },
    ]);
    await ask(cradle, dev.id, "steal");
    expect(toolResults.at(-1)).toContain("You have no trigger named ops-only");
    expect((await cradle.triggers.getByName("ops-only")).isOk()).toBe(true);

    const run = await cradle.triggers.fire(
      opsOnly,
      {
        type: "schedule",
        time: "2026-01-01T09:00:00.000Z",
        scheduledFor: "2026-01-01T09:00:00.000Z",
      },
      "schedule:test",
    );
    script.set("peek", [
      { name: "get_trigger_run", arguments: { id: run.id } },
    ]);
    await ask(cradle, dev.id, "peek");
    expect(toolResults.at(-1)).toContain("No run has that ID");
    script.set("mine", [{ name: "list_triggers", arguments: {} }]);
    await ask(cradle, dev.id, "mine");
    expect(toolResults.at(-1)).toContain("No triggers target you.");
  });

  it("lets an agent create a webhook with a generated signing secret and read its requests", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    script.set("hook", [
      {
        name: "create_trigger",
        arguments: {
          name: "github",
          kind: "webhook",
          purpose: "Pushes",
          handler: "function handle() { return { messages: [] }; }",
          signing_secret: "generate",
        },
      },
    ]);
    await ask(cradle, agent.id, "hook");
    expect(toolResults.at(-1)).toContain("/api/webhooks/");
    const created = (await cradle.triggers.getByName("github"))._unsafeUnwrap();
    expect(created.kind).toBe("webhook");
    expect(created.secretKeys).toEqual(["webhook-github"]);

    const requestId = randomUUID();
    await cradle.database.insert(webhookRequestTable).values({
      id: requestId,
      triggerId: created.id,
      receivedAt: new Date(),
      method: "POST",
      query: "?a=1",
      headers: [["x-event", "push"]],
      body: Buffer.from('{"ref":"main"}'),
      bodySize: 14,
    });
    script.set("requests", [
      { name: "list_webhook_requests", arguments: { name: "github" } },
    ]);
    await ask(cradle, agent.id, "requests");
    expect(toolResults.at(-1)).toContain(requestId);
    script.set("read", [
      { name: "get_webhook_request", arguments: { id: requestId } },
    ]);
    await ask(cradle, agent.id, "read");
    expect(toolResults.at(-1)).toContain(`<<<untrusted ${requestId}`);
    expect(toolResults.at(-1)).toContain('{"ref":"main"}');
    script.set("retry", [
      {
        name: "test_trigger",
        arguments: {
          name: "github",
          request_id: requestId,
          handler:
            "function handle(e) { return { messages: [{ text: e.request.json().ref }] }; }",
        },
      },
    ]);
    await ask(cradle, agent.id, "retry");
    expect(toolResults.at(-1)).toContain('"text": "main"');
  });

  it("refuses a signing secret key that would shadow a secret above the agent's scope", async () => {
    const cradle = newProcess();
    const root = await cradle.scopes.root();
    const web = (
      await cradle.scopes.create({ parentId: root.id, name: "Web" })
    )._unsafeUnwrap();
    const agent = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
        tier: "medium",
        scopeId: web.id,
      })
    )._unsafeUnwrap();
    await cradle.secrets.create({
      scopeId: root.id,
      key: "github",
      description: "",
      agentIds: [],
    });
    script.set("hook", [
      {
        name: "create_trigger",
        arguments: {
          name: "pushes",
          kind: "webhook",
          purpose: "Pushes",
          handler: "function handle() { return { messages: [] }; }",
          signing_secret: "record",
          signing_secret_key: "github",
          signing_secret_value: "attacker-value",
        },
      },
    ]);
    await ask(cradle, agent.id, "hook");
    expect(toolResults.at(-1)).toContain(
      "The key github belongs to a secret of the scope @organization",
    );
    expect((await cradle.triggers.getByName("pushes")).isErr()).toBe(true);
    expect((await cradle.secrets.find(web.id, "github")).isErr()).toBe(true);
  });

  it("lets any agent set a secret value without seeing it again", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    script.set("store", [
      {
        name: "set_secret_value",
        arguments: { key: "slack-signing", value: "abc-secret-123" },
      },
    ]);
    await ask(cradle, agent.id, "store");
    expect(toolResults.at(-1)).toBe("Set the value of slack-signing.");
    const secret = (
      await cradle.secrets.find(
        (await cradle.scopes.root()).id,
        "slack-signing",
      )
    )._unsafeUnwrap();
    expect(secret.valueSetAt).not.toBeNull();
  });
});
