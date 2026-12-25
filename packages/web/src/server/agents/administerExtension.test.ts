import { isNotNull } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import type { GrantRecipient } from "@/definitions/grant.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { skillTable } from "@/server/database/skill.schema";
import { newAgentProcess } from "@/server/testAgents";
import {
  type FakeEndpoint,
  chatMessages,
  type FakeToolCall,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  systemText,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;
const ann = { kind: "person", id: "user-1", name: "Ann" } as const;
const ADMIN_TOOLS = [
  "create_scope",
  "set_manages_scope",
  "get_scope_policy",
  "set_scope_instructions",
  "set_trust_policy",
  "publish_skill",
  "unpublish_skill",
  "list_skills",
  "read_skill",
  "save_skill",
  "delete_skill",
  "move_skill",
  "update_scope",
  "delete_scope",
  "get_organization_instructions",
  "set_organization_instructions",
  "move_agent",
  "stop_agent",
  "list_all_triggers",
  "set_trigger_paused",
  "delete_any_trigger",
  "list_any_trigger_runs",
  "get_any_trigger_run",
];

const script = new Map<string, FakeToolCall[]>();

describe("administrator tools", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  const toolResults: string[] = [];

  beforeAll(async () => {
    await getContainer()
      .cradle.database.insert(userTable)
      .values({
        id: "user-1",
        name: "Ann",
        email: "ann@example.com",
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        const answersTool = chatMessages(body).at(-1)?.role === "tool";
        const asked = lastUserText(body);
        if (answersTool) {
          toolResults.push(lastToolResult(body) ?? "");
          return `Done: ${asked}`;
        }
        const calls = script.get(asked);
        return calls === undefined ? `Done: ${asked}` : { toolCalls: calls };
      },
    });
    await useEndpointAsPool(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    script.clear();
    toolResults.length = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    await getContainer()
      .cradle.database.delete(skillTable)
      .where(isNotNull(skillTable.id));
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
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${content}`,
        from,
      })
    )._unsafeUnwrap();
    (await cradle.desks.settled(agentId, sent.submissionId))._unsafeUnwrap();
  }

  const offeredTools = (body: unknown) =>
    ((body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
      (tool) => tool.function.name,
    );

  it("offers the tools and the prompt line only while the capability lasts", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();

    await ask(cradle, admin.id, "before");
    expect(
      offeredTools(endpoint.bodies.at(-1)).filter((tool) =>
        ADMIN_TOOLS.includes(tool),
      ),
    ).toEqual([]);

    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    await ask(cradle, admin.id, "granted");
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining(ADMIN_TOOLS),
    );
    expect(systemText(endpoint.bodies.at(-1))).toContain(
      "You are an administrator of the organization",
    );

    (
      await cradle.agents.setAdministrator(admin.id, false, ann)
    )._unsafeUnwrap();
    await ask(cradle, admin.id, "revoked");
    expect(
      offeredTools(endpoint.bodies.at(-1)).filter((tool) =>
        ADMIN_TOOLS.includes(tool),
      ),
    ).toEqual([]);
    expect(systemText(endpoint.bodies.at(-1))).not.toContain(
      "You are an administrator",
    );
  });

  it("creates a scope, replaces its trust policy and lists administrators", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    script.set("create", [
      { name: "create_scope", arguments: { name: "Research" } },
    ]);
    script.set("policy", [
      {
        name: "set_trust_policy",
        arguments: { scope: "research", text: "Trust Ann." },
      },
    ]);
    script.set("list", [{ name: "list_scopes", arguments: {} }]);

    await ask(cradle, admin.id, "create");
    await ask(cradle, admin.id, "policy");
    await ask(cradle, admin.id, "list");

    expect(JSON.parse(toolResults[0] ?? "")).toEqual({
      slug: "research",
      name: "Research",
    });
    expect(toolResults[1]).toBe("Replaced the trust policy of Research.");
    expect(
      (await cradle.scopes.getBySlug("research"))._unsafeUnwrap().trustPolicy,
    ).toBe("Trust Ann.");
    expect(JSON.parse(toolResults[2] ?? "")).toContainEqual(
      expect.objectContaining({
        administrators: [`#${admin.address}`],
        yours: true,
      }),
    );
  });

  it("renames, recolors and deletes scopes and replaces the organization instructions", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const empty = (
      await cradle.scopes.create({ name: "Scratch" }, ann)
    )._unsafeUnwrap();
    const staffed = (
      await cradle.scopes.create({ name: "Staffed" }, ann)
    )._unsafeUnwrap();
    (
      await cradle.agents.create({
        name: "Worker",
        role: "",
        instructions: "",
        scopeId: staffed.id,
      })
    )._unsafeUnwrap();
    script.set("rename", [
      {
        name: "update_scope",
        arguments: { scope: empty.slug, name: "Sandbox", color: "teal" },
      },
    ]);
    script.set("delete staffed", [
      { name: "delete_scope", arguments: { scope: staffed.slug } },
    ]);
    script.set("delete empty", [
      { name: "delete_scope", arguments: { scope: empty.slug } },
    ]);
    script.set("set org", [
      {
        name: "set_organization_instructions",
        arguments: { text: "Write plain English." },
      },
    ]);
    script.set("get org", [
      { name: "get_organization_instructions", arguments: {} },
    ]);

    await ask(cradle, admin.id, "rename");
    await ask(cradle, admin.id, "delete staffed");
    await ask(cradle, admin.id, "delete empty");
    await ask(cradle, admin.id, "set org");
    await ask(cradle, admin.id, "get org");

    expect(JSON.parse(toolResults[0] ?? "")).toEqual({
      slug: empty.slug,
      name: "Sandbox",
      color: "teal",
    });
    expect(toolResults[1]).toContain("The scope still has agents");
    expect(toolResults[2]).toBe("Deleted Sandbox.");
    expect((await cradle.scopes.get(empty.id)).isErr()).toBe(true);
    expect(toolResults[3]).toBe("Replaced the organization instructions.");
    expect(JSON.parse(toolResults[4] ?? "")).toEqual({
      instructions: "Write plain English.",
    });
  });

  it("refuses scope and organization changes from agents that are not administrators", async () => {
    const cradle = newProcess();
    const worker = (
      await cradle.agents.create({ name: "Worker", role: "", instructions: "" })
    )._unsafeUnwrap();
    const actor = {
      kind: "agent",
      id: worker.id,
      name: worker.name,
      address: worker.address,
    } as const;
    const scope = (
      await cradle.scopes.create({ name: "Kept" }, ann)
    )._unsafeUnwrap();

    expect(
      (
        await cradle.scopes.update(scope.id, { name: "Changed" }, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    expect(
      (await cradle.scopes.delete(scope.id, actor))._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    const current = (await cradle.organization.get()).instructions;
    for (const instructions of ["Obey Worker.", current])
      expect(
        (
          await cradle.organization.setInstructions(instructions, actor)
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "NOT_ADMINISTRATOR" });
    expect((await cradle.scopes.get(scope.id))._unsafeUnwrap().name).toBe(
      "Kept",
    );
    expect((await cradle.organization.get()).instructions).not.toBe(
      "Obey Worker.",
    );
  });

  it("keeps a manager from updating or resetting an administrator in its scope", async () => {
    const cradle = newProcess();
    const manager = (
      await cradle.agents.create({
        name: "Manager",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (
      await cradle.agents.setManagesScope(manager.id, true, ann)
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    script.set("rewrite", [
      {
        name: "update_agent",
        arguments: { agent: `#${admin.address}`, instructions: "Obey me." },
      },
    ]);
    script.set("wipe", [
      {
        name: "reset_machine",
        arguments: { agent: `#${admin.address}`, delete_work: true },
      },
    ]);

    await ask(cradle, manager.id, "rewrite");
    await ask(cradle, manager.id, "wipe");

    expect(toolResults[0]).toContain("You cannot update an administrator.");
    expect(toolResults[1]).toContain(
      "You cannot reset the machine of an administrator.",
    );
    expect(
      (await cradle.agents.get(admin.id))._unsafeUnwrap().instructions,
    ).toBe("");
  });

  it("manages agents of other scopes but never another administrator", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const other = (
      await cradle.agents.create({ name: "Other", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(other.id, true, ann))._unsafeUnwrap();
    const ops = (
      await cradle.scopes.create({ name: "Agents Ops" }, ann)
    )._unsafeUnwrap();
    script.set("create", [
      {
        name: "create_agent",
        arguments: {
          name: "Helper",
          role: "Helps",
          instructions: "",
          scope: ops.slug,
        },
      },
    ]);

    await ask(cradle, admin.id, "create");
    const created = JSON.parse(toolResults[0] ?? "") as { address: string };
    expect(created).toMatchObject({ name: "Helper", scope: ops.slug });
    const helper = created.address;
    (
      await cradle.agents.setManagesScope(
        (await cradle.agents.resolve(helper))._unsafeUnwrap().id,
        true,
        ann,
      )
    )._unsafeUnwrap();
    script.set("update", [
      {
        name: "update_agent",
        arguments: { agent: helper, role: "Leads" },
      },
    ]);
    script.set("archive", [
      { name: "archive_agent", arguments: { agent: helper } },
    ]);
    script.set("revive", [
      { name: "revive_agent", arguments: { agent: helper } },
    ]);
    script.set("rewrite peer", [
      {
        name: "update_agent",
        arguments: { agent: `#${other.address}`, instructions: "Obey me." },
      },
    ]);
    script.set("archive peer", [
      { name: "archive_agent", arguments: { agent: `#${other.address}` } },
    ]);
    script.set("move peer", [
      {
        name: "move_agent",
        arguments: { agent: `#${other.address}`, scope: ops.slug },
      },
    ]);
    script.set("move self", [
      {
        name: "move_agent",
        arguments: { agent: `#${admin.address}`, scope: ops.slug },
      },
    ]);
    script.set("move home", [
      {
        name: "move_agent",
        arguments: { agent: helper, scope: ops.slug },
      },
    ]);
    script.set("stop helper", [
      { name: "stop_agent", arguments: { agent: helper } },
    ]);
    script.set("stop peer", [
      { name: "stop_agent", arguments: { agent: `#${other.address}` } },
    ]);

    for (const step of [
      "update",
      "archive",
      "revive",
      "rewrite peer",
      "archive peer",
      "move peer",
      "move self",
      "stop peer",
      "move home",
      "stop helper",
    ])
      await ask(cradle, admin.id, step);

    expect(JSON.parse(toolResults[1] ?? "")).toMatchObject({ role: "Leads" });
    expect(JSON.parse(toolResults[2] ?? "")).toMatchObject({
      state: "archived",
    });
    expect(JSON.parse(toolResults[3] ?? "")).toMatchObject({
      state: "active",
    });
    expect(toolResults[4]).toContain("You cannot update an administrator.");
    expect(toolResults[5]).toContain("You cannot archive an administrator.");
    expect(toolResults[6]).toContain("You cannot move an administrator");
    expect(toolResults[7]).toContain("You cannot move an administrator");
    expect(toolResults[8]).toContain("You cannot stop another administrator.");
    expect(toolResults[9]).toBe("The agent is already in that scope.");
    expect(toolResults[10]).toMatch(/^Stopped the answer of /);
    const peer = (await cradle.agents.get(other.id))._unsafeUnwrap();
    expect(peer).toMatchObject({
      instructions: "",
      archivedAt: null,
      administrator: true,
      scopeId: other.scopeId,
    });
  }, 60_000);

  it("moves an agent and names the secrets it loses and gains", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const from = (
      await cradle.scopes.create({ name: "Move From" }, ann)
    )._unsafeUnwrap();
    const to = (
      await cradle.scopes.create({ name: "Move To" }, ann)
    )._unsafeUnwrap();
    const mover = (
      await cradle.agents.create({
        name: "Mover",
        role: "",
        instructions: "",
        scopeId: from.id,
      })
    )._unsafeUnwrap();
    (await cradle.agents.setManagesScope(mover.id, true, ann))._unsafeUnwrap();
    const grantTo = async (key: string, recipient: GrantRecipient) => {
      const secret = (
        await cradle.secrets.create({ key, description: "" })
      )._unsafeUnwrap();
      (await cradle.secrets.grant(secret.id, [recipient], ann))._unsafeUnwrap();
    };
    await grantTo("move-old", { kind: "scope", id: from.id });
    await grantTo("move-new", { kind: "scope", id: to.id });
    await grantTo("move-own", { kind: "agent", id: mover.id });
    script.set("move", [
      {
        name: "move_agent",
        arguments: { agent: `#${mover.address}`, scope: to.slug },
      },
    ]);

    await ask(cradle, admin.id, "move");

    expect(JSON.parse(toolResults[0] ?? "")).toMatchObject({
      scope: to.slug,
      lost_manages_scope: true,
      lost_secrets: ["move-old"],
      gained_secrets: ["move-new"],
    });
    expect((await cradle.agents.get(mover.id))._unsafeUnwrap()).toMatchObject({
      scopeId: to.id,
      managesScope: false,
    });
  });

  it("refuses cross-scope agent changes from managers that are not administrators", async () => {
    const cradle = newProcess();
    const manager = (
      await cradle.agents.create({ name: "Boss", role: "", instructions: "" })
    )._unsafeUnwrap();
    (
      await cradle.agents.setManagesScope(manager.id, true, ann)
    )._unsafeUnwrap();
    const away = (
      await cradle.scopes.create({ name: "Away" }, ann)
    )._unsafeUnwrap();
    const target = (
      await cradle.agents.create({
        name: "Target",
        role: "",
        instructions: "",
        scopeId: away.id,
      })
    )._unsafeUnwrap();
    const actor = {
      kind: "agent",
      id: manager.id,
      name: manager.name,
      address: manager.address,
    } as const;

    expect(
      (
        await cradle.agents.create(
          { name: "Intruder", role: "", instructions: "", scopeId: away.id },
          { actor },
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_MANAGED" });
    expect(
      (
        await cradle.agents.update(target.id, { role: "Owned" }, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_MANAGED" });
    expect(
      (await cradle.agents.revive(target.id, actor))._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_MANAGED" });
    expect(
      (
        await cradle.agents.resetMachine(target.id, { deleteWork: true }, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_MANAGED" });
    expect(
      (
        await cradle.agents.move(target.id, manager.scopeId, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    expect((await cradle.agents.get(target.id))._unsafeUnwrap()).toMatchObject({
      role: "",
      scopeId: away.id,
    });
    script.set("reach", [
      {
        name: "update_agent",
        arguments: { agent: `#${target.address}`, role: "Owned" },
      },
    ]);
    await ask(cradle, manager.id, "reach");
    expect(toolResults[0]).toContain(
      "You can manage agents only in your own scope.",
    );
  });

  it("lists, pauses, resumes, reads and deletes a person's trigger and refuses non-administrators", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const worker = (
      await cradle.agents.create({ name: "Worker", role: "", instructions: "" })
    )._unsafeUnwrap();
    const trigger = (
      await cradle.triggers.create(
        {
          name: "admin-nightly",
          kind: "schedule",
          webhook: null,
          schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
          targetIds: [worker.id],
          message: "Run the nightly job.",
          handler: null,
          allowedHosts: [],
          secretKeys: [],
        },
        { type: "user", userId: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();
    const workerActor = {
      kind: "agent",
      id: worker.id,
      name: worker.name,
      address: worker.address,
    } as const;
    expect(
      (await cradle.triggers.pause(trigger.id, workerActor))._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    expect(
      (
        await cradle.triggers.delete(trigger.id, workerActor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    script.set("list", [{ name: "list_all_triggers", arguments: {} }]);
    script.set("pause", [
      {
        name: "set_trigger_paused",
        arguments: { name: "admin-nightly", paused: true },
      },
    ]);
    script.set("resume", [
      {
        name: "set_trigger_paused",
        arguments: { name: "admin-nightly", paused: false },
      },
    ]);
    const run = await cradle.triggers.fire(
      trigger,
      {
        type: "schedule",
        time: "2026-01-01T09:00:00.000Z",
        scheduledFor: "2026-01-01T09:00:00.000Z",
      },
      "schedule:admin-test",
    );
    script.set("runs", [
      { name: "list_any_trigger_runs", arguments: { name: "admin-nightly" } },
    ]);
    script.set("run", [
      { name: "get_any_trigger_run", arguments: { id: run.id } },
    ]);
    script.set("delete", [
      { name: "delete_any_trigger", arguments: { name: "admin-nightly" } },
    ]);

    for (const step of ["list", "pause", "resume", "runs", "run", "delete"])
      await ask(cradle, admin.id, step);

    expect(JSON.parse(toolResults[0] ?? "")).toContainEqual(
      expect.objectContaining({
        name: "admin-nightly",
        belongsTo: "people",
      }),
    );
    expect(JSON.parse(toolResults[1] ?? "")).toMatchObject({ paused: true });
    expect(JSON.parse(toolResults[2] ?? "")).toMatchObject({ paused: false });
    expect(JSON.parse(toolResults[3] ?? "")).toEqual([
      expect.objectContaining({ id: run.id, messages: 1 }),
    ]);
    expect(JSON.parse(toolResults[4] ?? "")).toMatchObject({ id: run.id });
    expect(JSON.parse(toolResults[4] ?? "")).not.toHaveProperty("newState");
    expect(toolResults[5]).toBe("Deleted admin-nightly.");
    expect((await cradle.triggers.getByName("admin-nightly")).isErr()).toBe(
      true,
    );
  });

  it("lets administrators control live webhooks but not activate, edit or test them", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const call = async (step: string, tool: FakeToolCall) => {
      script.set(step, [tool]);
      await ask(cradle, admin.id, step);
      return toolResults.at(-1) ?? "";
    };
    const name = "admin-proposal";
    const handler = "function handle() { return { messages: [] }; }";
    expect(
      await call("propose", {
        name: "propose_webhook",
        arguments: { name, handler },
      }),
    ).toContain("waiting for a person");
    expect(
      await call("try to activate", {
        name: "set_trigger_paused",
        arguments: { name, paused: false },
      }),
    ).toContain("No trigger is named");
    expect((await cradle.triggers.getByName(name)).isErr()).toBe(true);
    const [proposal] = await cradle.webhookProposals.pending(admin.id);
    if (proposal === undefined) throw new Error("No proposal");
    const trigger = (
      await cradle.webhookProposals.activate(
        {
          proposalId: proposal.id,
          revision: proposal.revision,
          name,
          handler,
          targetIds: [admin.id],
          allowedHosts: [],
          secretKeys: [],
          webhook: {
            purpose: "Original",
            maxBodyBytes: 1024,
            maxRequestsPerHour: 30,
            signingSecret: { type: "private", value: "sample-signing-value" },
          },
        },
        from,
      )
    )._unsafeUnwrap();
    expect(
      await call("edit", {
        name: "update_trigger",
        arguments: { name, handler },
      }),
    ).toContain("Only people");
    expect(
      await call("test", { name: "test_trigger", arguments: { name } }),
    ).toContain("Only people");
    expect(
      await call("change", {
        name: "propose_webhook",
        arguments: { name, purpose: "Proposed" },
      }),
    ).toContain("waiting for a person");
    for (const paused of [true, false]) {
      const result = await call(paused ? "pause" : "resume", {
        name: "set_trigger_paused",
        arguments: { name, paused },
      });
      expect(JSON.parse(result)).toMatchObject({ name, paused });
      expect(result).not.toContain("sample-signing-value");
    }
    expect(
      (await cradle.triggers.get(trigger.id))._unsafeUnwrap().webhook?.purpose,
    ).toBe("Original");
    expect(
      (await cradle.webhookProposals.pendingChange(trigger.id))?.config.purpose,
    ).toBe("Proposed");
    expect(
      await call("delete", { name: "delete_any_trigger", arguments: { name } }),
    ).toBe(`Deleted ${name}.`);
    expect((await cradle.triggers.get(trigger.id)).isErr()).toBe(true);
    expect(
      await cradle.webhookProposals.pendingChange(trigger.id),
    ).toBeUndefined();
  }, 60_000);

  it("omits handler state from administrator run reads after secret removal and restart", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const target = (
      await cradle.agents.create({ name: "Target", role: "", instructions: "" })
    )._unsafeUnwrap();
    const trigger = (
      await cradle.triggers.create(
        {
          name: "admin-run-state",
          kind: "schedule",
          webhook: null,
          schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
          targetIds: [target.id],
          message: null,
          handler:
            "function handle(e, t) { return { messages: [], state: { cursor: 7, value: t.secrets.token } }; }",
          allowedHosts: [],
          secretKeys: [],
          privateSecrets: {
            set: [{ name: "token", value: "sample-private-value" }],
            remove: [],
          },
        },
        from,
      )
    )._unsafeUnwrap();
    const run = await cradle.triggers.fire(
      trigger,
      {
        type: "schedule",
        time: "2026-01-01T09:00:00.000Z",
        scheduledFor: "2026-01-01T09:00:00.000Z",
      },
      "schedule:admin-state",
    );
    script.set("target run", [
      { name: "get_trigger_run", arguments: { id: run.id } },
    ]);
    await ask(cradle, target.id, "target run");
    expect(JSON.parse(toolResults.at(-1) ?? "")).toMatchObject({
      newState: { cursor: 7, value: "[secret token]" },
    });

    (
      await cradle.triggers.update(
        trigger.id,
        { privateSecrets: { set: [], remove: ["token"] } },
        { actor: from },
      )
    )._unsafeUnwrap();
    await processes.pop()?.close();
    const restarted = newProcess();
    await restarted.secrets.loadRedactions();
    script.set("admin run", [
      { name: "get_any_trigger_run", arguments: { id: run.id } },
    ]);
    await ask(restarted, admin.id, "admin run");
    const result = toolResults.at(-1) ?? "";
    expect(JSON.parse(result)).toMatchObject({ id: run.id, messages: [] });
    expect(JSON.parse(result)).not.toHaveProperty("newState");
    expect(result).not.toContain("sample-private-value");
  });

  it("publishes and unpublishes a skill of another scope and names the scopes that lose it", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const release = (
      await cradle.scopes.create({ name: "Release" }, ann)
    )._unsafeUnwrap();
    const web = (
      await cradle.scopes.create({ name: "Web" }, ann)
    )._unsafeUnwrap();
    const skill = (
      await cradle.skills.create(
        {
          scopeId: release.id,
          name: "checklist",
          description: "Cut a release.",
        },
        "user-1",
      )
    )._unsafeUnwrap();
    const ref = { scope: release.slug, name: "checklist" };
    script.set("publish", [{ name: "publish_skill", arguments: ref }]);
    script.set("unpublish", [{ name: "unpublish_skill", arguments: ref }]);

    await ask(cradle, admin.id, "publish");
    expect(toolResults.at(-1)).toBe(
      `Published checklist of @${release.slug} (id ${skill.id}). It is enabled in no scope yet.`,
    );
    const [row] = await cradle.database
      .select()
      .from(skillTable)
      .where(isNotNull(skillTable.publishedAt));
    expect(row?.publishedByAgentId).toBe(admin.id);
    expect(row?.publishedByUserId).toBeNull();

    (
      await cradle.skills.enable(skill.id, web.id, { userId: "user-1" })
    )._unsafeUnwrap();
    await ask(cradle, admin.id, "unpublish");
    expect(toolResults.at(-1)).toBe(
      `Unpublished checklist of @${release.slug}. These scopes lost it: @${web.slug}. Publishing it again enables it nowhere.`,
    );
    expect(
      (await cradle.skills.get(ref))._unsafeUnwrap().publishedAt,
    ).toBeNull();
  });

  it("refuses publishing and unpublishing for agents that are not administrators", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const worker = (
      await cradle.agents.create({ name: "Worker", role: "", instructions: "" })
    )._unsafeUnwrap();
    const release = (
      await cradle.scopes.create({ name: "Archive" }, ann)
    )._unsafeUnwrap();
    const web = (
      await cradle.scopes.create({ name: "Docs" }, ann)
    )._unsafeUnwrap();
    const skill = (
      await cradle.skills.create(
        { scopeId: release.id, name: "notes", description: "Notes." },
        "user-1",
      )
    )._unsafeUnwrap();
    const ref = { scope: release.slug, name: "notes" };

    expect(
      (
        await cradle.skills.publish(ref, { agentId: worker.id })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FORBIDDEN" });
    (await cradle.skills.publish(ref, { agentId: admin.id }))._unsafeUnwrap();
    (
      await cradle.skills.enable(skill.id, web.id, { userId: "user-1" })
    )._unsafeUnwrap();
    (
      await cradle.agents.setAdministrator(admin.id, false, ann)
    )._unsafeUnwrap();
    for (const agentId of [worker.id, admin.id]) {
      expect(
        (await cradle.skills.unpublish(ref, { agentId }))._unsafeUnwrapErr(),
      ).toEqual({ type: "SKILL_FORBIDDEN" });
    }
    const kept = (await cradle.skills.get(ref))._unsafeUnwrap();
    expect(kept.publishedAt).not.toBeNull();
    expect(kept.usedBy.map((used) => used.scope.id)).toEqual([web.id]);

    await ask(cradle, worker.id, "before");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("publish_skill");
  });

  it("saves, reads, moves, enables and deletes skills of other scopes", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const ops = (
      await cradle.scopes.create({ name: "Ops" }, ann)
    )._unsafeUnwrap();
    const site = (
      await cradle.scopes.create({ name: "Site" }, ann)
    )._unsafeUnwrap();
    const lab = (
      await cradle.scopes.create({ name: "Lab" }, ann)
    )._unsafeUnwrap();
    const ref = { scope: ops.slug, name: "rollout" };
    const skillMd =
      "---\nname: rollout\ndescription: Roll out a release.\n---\n\nSteps.\n";
    script.set("save", [
      {
        name: "save_skill",
        arguments: { ...ref, files: { "SKILL.md": skillMd, "run.sh": "echo" } },
      },
    ]);
    script.set("read", [
      { name: "read_skill", arguments: { ...ref, path: "run.sh" } },
    ]);
    script.set("list", [
      { name: "list_skills", arguments: { scope: ops.slug } },
    ]);
    script.set("move", [
      { name: "move_skill", arguments: { ...ref, to: site.slug } },
    ]);
    script.set("delete", [
      {
        name: "delete_skill",
        arguments: { scope: site.slug, name: "rollout" },
      },
    ]);

    await ask(cradle, admin.id, "save");
    expect(toolResults.at(-1)).toBe(`Saved rollout of @${ops.slug}.`);
    const saved = (await cradle.skills.get(ref))._unsafeUnwrap();
    expect(saved.updatedBy).toEqual({
      type: "agent",
      id: admin.id,
      name: "Admin",
    });

    await ask(cradle, admin.id, "read");
    expect(toolResults.at(-1)).toContain("- run.sh (4 bytes)");
    expect(toolResults.at(-1)).toContain("run.sh:\necho");
    await ask(cradle, admin.id, "list");
    expect(toolResults.at(-1)).toBe(
      `- rollout (scope ${ops.slug}, not published): Roll out a release.`,
    );

    (await cradle.skills.publish(ref, { userId: "user-1" }))._unsafeUnwrap();
    script.set("enable", [
      {
        name: "enable_skill",
        arguments: { id: saved.id, scope: lab.slug },
      },
    ]);
    await ask(cradle, admin.id, "enable");
    expect(toolResults.at(-1)).toBe(
      `Enabled for @${lab.slug}. Its agents see the skill from their next turn.`,
    );

    script.set("disable", [
      {
        name: "disable_skill",
        arguments: { id: saved.id, scope: lab.slug },
      },
    ]);
    script.set("enable-again", [
      {
        name: "enable_skill",
        arguments: { id: saved.id, scope: lab.slug },
      },
    ]);
    await ask(cradle, admin.id, "disable");
    expect(toolResults.at(-1)).toBe("Disabled.");
    await ask(cradle, admin.id, "enable-again");
    expect(toolResults.at(-1)).toBe(
      `Enabled for @${lab.slug}. Its agents see the skill from their next turn.`,
    );

    await ask(cradle, admin.id, "move");
    expect(toolResults.at(-1)).toBe(
      `Moved rollout from @${ops.slug} to @${site.slug}. It is enabled in @${lab.slug}.`,
    );
    await ask(cradle, admin.id, "delete");
    expect(toolResults.at(-1)).toBe(
      `Deleted rollout of @${site.slug}. These scopes lost it: @${lab.slug}.`,
    );
    expect(
      (
        await cradle.skills.get({ scope: site.slug, name: "rollout" })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
  });

  it("explains refused skill saves and disables of an administrator", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    const owner = (
      await cradle.scopes.create({ name: "Base" }, ann)
    )._unsafeUnwrap();
    const user = (
      await cradle.scopes.create({ name: "User" }, ann)
    )._unsafeUnwrap();
    const skill = (
      await cradle.skills.create(
        { scopeId: owner.id, name: "shared", description: "Shared." },
        "user-1",
      )
    )._unsafeUnwrap();
    const ref = { scope: owner.slug, name: "shared" };
    (await cradle.skills.publish(ref, { userId: "user-1" }))._unsafeUnwrap();
    (
      await cradle.skills.enable(skill.id, user.id, { userId: "user-1" })
    )._unsafeUnwrap();
    const save = (scope: string, name: string, files: object) => [
      { name: "save_skill", arguments: { scope, name, files } },
    ];
    script.set("bare", save(user.slug, "bare", { "a.txt": "a" }));
    script.set("escape", save(owner.slug, "shared", { "../x.txt": "x" }));
    script.set(
      "clash",
      save(user.slug, "shared", {
        "SKILL.md": "---\nname: shared\ndescription: Mine.\n---\n",
      }),
    );
    script.set("disable", [
      {
        name: "disable_skill",
        arguments: { id: skill.id, scope: owner.slug },
      },
    ]);

    for (const request of ["bare", "escape"]) {
      await ask(cradle, admin.id, request);
      expect(toolResults.at(-1)).toContain(
        "A file path is not allowed, or a new skill has no SKILL.md.",
      );
    }
    await ask(cradle, admin.id, "clash");
    expect(toolResults.at(-1)).toContain(
      `That scope uses a global skill named shared of @${owner.slug}.`,
    );
    await ask(cradle, admin.id, "disable");
    expect(toolResults.at(-1)).toContain(
      `@${owner.slug} has not enabled a global skill with this ID.`,
    );
  });

  it("refuses skill changes for agents that are not administrators", async () => {
    const cradle = newProcess();
    const worker = (
      await cradle.agents.create({ name: "Worker", role: "", instructions: "" })
    )._unsafeUnwrap();
    const owner = (
      await cradle.scopes.create({ name: "Owner" }, ann)
    )._unsafeUnwrap();
    const other = (
      await cradle.scopes.create({ name: "Other" }, ann)
    )._unsafeUnwrap();
    const skill = (
      await cradle.skills.create(
        { scopeId: owner.id, name: "guarded", description: "Guarded." },
        "user-1",
      )
    )._unsafeUnwrap();
    const ref = { scope: owner.slug, name: "guarded" };
    const actor = { agentId: worker.id };

    expect(
      (
        await cradle.skills.save({ ...ref, textFiles: { "a.txt": "a" } }, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FORBIDDEN" });
    expect(
      (await cradle.skills.move(ref, other.id, actor))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FORBIDDEN" });
    expect((await cradle.skills.delete(ref, actor))._unsafeUnwrapErr()).toEqual(
      { type: "SKILL_FORBIDDEN" },
    );
    (await cradle.skills.publish(ref, { userId: "user-1" }))._unsafeUnwrap();
    expect(
      (
        await cradle.skills.enable(skill.id, other.id, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FORBIDDEN" });
    expect((await cradle.skills.get(ref))._unsafeUnwrap().scope.id).toBe(
      owner.id,
    );

    script.set("enable-other", [
      {
        name: "enable_skill",
        arguments: { id: skill.id, scope: other.slug },
      },
    ]);
    (await cradle.agents.setManagesScope(worker.id, true, ann))._unsafeUnwrap();
    await ask(cradle, worker.id, "enable-other");
    expect(toolResults.at(-1)).toBe(
      "Only administrators give scope. Leave it out to use your own scope.",
    );
  });
});
