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
  useEndpointAsPool,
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
    await useEndpointAsPool(getContainer().cradle, endpoint);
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
      })
    )._unsafeUnwrap();
    const ops = (
      await cradle.agents.create({
        name: "Ops",
        role: "",
        instructions: "",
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

  it("lets an agent propose a webhook, but not create, edit, test or delete one", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({ name: "Dev", role: "", instructions: "" })
    )._unsafeUnwrap();
    script.set("direct", [
      {
        name: "create_trigger",
        arguments: {
          name: "github",
          kind: "webhook",
          handler: "function handle() { return { messages: [] }; }",
        },
      },
    ]);
    await ask(cradle, agent.id, "direct");
    expect(toolResults.at(-1)).toContain("propose_webhook");
    expect((await cradle.triggers.getByName("github")).isErr()).toBe(true);

    script.set("propose", [
      {
        name: "propose_webhook",
        arguments: {
          name: "github",
          purpose: "Pushes",
          handler: "function handle() { return { messages: [] }; }",
          secrets: [{ name: "API_TOKEN", description: "Reads the pushes" }],
        },
      },
    ]);
    await ask(cradle, agent.id, "propose");
    expect(toolResults.at(-1)).toContain("waiting for a person");
    expect(toolResults.at(-1)).not.toContain("/api/webhooks/");
    expect((await cradle.triggers.getByName("github")).isErr()).toBe(true);
    const [proposal] = await cradle.webhookProposals.pending(agent.id);
    if (proposal === undefined) throw new Error("No proposal");
    expect(proposal.config).toMatchObject({
      name: "github",
      targetIds: [agent.id],
      signingKey: true,
      secrets: [{ name: "API_TOKEN", description: "Reads the pushes" }],
    });

    const { name, targetIds, handler, allowedHosts } = proposal.config;
    const created = (
      await cradle.webhookProposals.activate(
        {
          proposalId: proposal.id,
          revision: proposal.revision,
          name,
          targetIds,
          handler: `${handler} // shared-value-1`,
          allowedHosts,
          webhook: {
            purpose: "Pushes",
            maxBodyBytes: 1024,
            maxRequestsPerHour: 60,
            signingSecret: { type: "private", value: "signing-value-1" },
          },
          secretKeys: [],
          privateSecrets: {
            set: [{ name: "API_TOKEN", value: "token-value-1" }],
            remove: [],
          },
        },
        from,
      )
    )._unsafeUnwrap();
    script.set("code", [
      { name: "get_webhook", arguments: { name: "github" } },
    ]);
    await ask(cradle, agent.id, "code");
    expect(toolResults.at(-1)).toContain("function handle()");
    expect(toolResults.at(-1)).toContain("API_TOKEN");
    expect(toolResults.at(-1)).not.toContain("token-value-1");
    expect(toolResults.at(-1)).not.toContain("signing-value-1");

    const unrelated = (
      await cradle.secrets.create({ key: "UNRELATED", description: "" })
    )._unsafeUnwrap();
    await cradle.secrets.setValue(unrelated.id, "shared-value-1", {
      kind: "person",
      id: from.userId,
      name: from.name,
    });
    script.set("code again", [
      { name: "get_webhook", arguments: { name: "github" } },
    ]);
    await ask(cradle, agent.id, "code again");
    expect(toolResults.at(-1)).toContain("contains a credential");
    expect(toolResults.at(-1)).not.toContain("UNRELATED");
    expect(toolResults.at(-1)).not.toContain("function handle()");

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

    for (const [index, call] of [
      { name: "test_trigger", arguments: { name: "github" } },
      { name: "delete_trigger", arguments: { name: "github" } },
      { name: "update_trigger", arguments: { name: "github", paused: true } },
    ].entries()) {
      script.set(`refused ${String(index)}`, [call]);
      await ask(cradle, agent.id, `refused ${String(index)}`);
      expect(toolResults.at(-1)).toContain("Only people");
    }
    expect(
      (await cradle.triggers.get(created.id))._unsafeUnwrap().pausedAt,
    ).toBeNull();
  });

  it("lets an agent propose, replace and withdraw a change to a webhook that wakes it", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({ name: "Dev", role: "", instructions: "" })
    )._unsafeUnwrap();
    const other = (
      await cradle.agents.create({ name: "Other", role: "", instructions: "" })
    )._unsafeUnwrap();
    const webhook = (
      await cradle.triggers.create(
        {
          name: "deploys",
          kind: "webhook",
          schedule: null,
          webhook: {
            purpose: "Old purpose",
            maxBodyBytes: 1024,
            maxRequestsPerHour: 60,
            signingSecret: { type: "none" },
          },
          targetIds: [agent.id],
          message: null,
          handler: "function handle() { return { messages: [] }; }",
          allowedHosts: [],
          secretKeys: [],
        },
        from,
      )
    )._unsafeUnwrap();
    script.set("change", [
      {
        name: "propose_webhook",
        arguments: {
          name: "deploys",
          purpose: "New purpose",
          wakes: [`#${agent.address}`, `#${other.address}`],
        },
      },
    ]);
    await ask(cradle, agent.id, "change");
    expect(toolResults.at(-1)).toContain("current version keeps running");
    expect(
      (await cradle.webhookProposals.pendingChange(webhook.id))?.config,
    ).toMatchObject({
      purpose: "New purpose",
      targetIds: [agent.id, other.id],
      handler: "function handle() { return { messages: [] }; }",
    });
    expect(
      (await cradle.triggers.get(webhook.id))._unsafeUnwrap().webhook?.purpose,
    ).toBe("Old purpose");

    script.set("outsider", [
      {
        name: "propose_webhook",
        arguments: { name: "deploys", purpose: "Mine" },
      },
    ]);
    await ask(cradle, other.id, "outsider");
    expect(toolResults.at(-1)).toContain("No webhook named deploys wakes you");

    script.set("withdraw", [
      {
        name: "propose_webhook",
        arguments: { name: "deploys", withdraw: true },
      },
    ]);
    await ask(cradle, agent.id, "withdraw");
    expect(toolResults.at(-1)).toContain("Withdrew");
    expect(
      await cradle.webhookProposals.pendingChange(webhook.id),
    ).toBeUndefined();
  });

  it("lets any agent set a secret value without seeing it again", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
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
    const secret = (await cradle.secrets.find("slack-signing"))._unsafeUnwrap();
    expect(secret.valueSetAt).not.toBeNull();
  });
});
