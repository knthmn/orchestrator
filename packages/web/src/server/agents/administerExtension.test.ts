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
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("create_scope");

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
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("create_scope");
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
});
