import { isNotNull } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { ScopeActor } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { AgentRow } from "@/server/services/AgentService";
import { newAgentProcess } from "@/server/testAgents";
import { useTestDependencies } from "@/server/testUtils";

const ann = { kind: "person", id: "user-1", name: "Ann" } as const;

function actor(agent: AgentRow): ScopeActor {
  return {
    kind: "agent",
    id: agent.id,
    name: agent.name,
    address: agent.address,
  };
}

describe("administration", () => {
  const { getContainer } = useTestDependencies();
  let agentProcess: ReturnType<typeof newAgentProcess> | undefined;

  function cradle(): Cradle {
    agentProcess ??= newAgentProcess(getContainer().cradle);
    return agentProcess.cradle;
  }

  afterEach(async () => {
    await agentProcess?.close();
    agentProcess = undefined;
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(isNotNull(agentTable.id));
  });

  async function newAgent(name: string, scopeId?: string) {
    return (
      await cradle().agents.create({
        name,
        role: "",
        instructions: "",
        ...(scopeId === undefined ? {} : { scopeId }),
      })
    )._unsafeUnwrap();
  }

  async function newScope(name: string) {
    return (await cradle().scopes.create({ name }, ann))._unsafeUnwrap();
  }

  it("records who granted the capability and clears it on revoke", async () => {
    const { agents } = cradle();
    const admin = await newAgent("Admin");

    const granted = (
      await agents.setAdministrator(admin.id, true, ann)
    )._unsafeUnwrap();
    expect(granted.administrator).toBe(true);
    expect(granted.administratorGrantedBy).toEqual(ann);
    expect(granted.administratorGrantedAt).toBeInstanceOf(Date);

    const revoked = (
      await agents.setAdministrator(admin.id, false, ann)
    )._unsafeUnwrap();
    expect(revoked).toMatchObject({
      administrator: false,
      administratorGrantedAt: null,
      administratorGrantedBy: null,
    });
  });

  it("does not grant an archived agent", async () => {
    const { agents } = cradle();
    const agent = await newAgent("Retired");
    (await agents.archive(agent.id))._unsafeUnwrap();

    expect(
      (await agents.setAdministrator(agent.id, true, ann))._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_ARCHIVED" });
  });

  it("clears the capability on archive and move, and revive does not restore it", async () => {
    const { agents } = cradle();
    const archived = await newAgent("Archived");
    const moved = await newAgent("Moved");
    const other = await newScope("Other");
    for (const agent of [archived, moved])
      (await agents.setAdministrator(agent.id, true, ann))._unsafeUnwrap();

    (await agents.archive(archived.id))._unsafeUnwrap();
    expect(
      (await agents.revive(archived.id))._unsafeUnwrap().administrator,
    ).toBe(false);
    expect(
      (await agents.move(moved.id, other.id))._unsafeUnwrap(),
    ).toMatchObject({ administrator: false, administratorGrantedBy: null });
  });

  it("lets an administrator change every scope, its own included", async () => {
    const { agents, scopes } = cradle();
    const admin = await newAgent("Admin");
    (await agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();

    const created = (
      await scopes.create({ name: "Research" }, actor(admin))
    )._unsafeUnwrap();
    const worker = await newAgent("Worker", created.id);
    expect(
      (
        await agents.setManagesScope(worker.id, true, actor(admin))
      )._unsafeUnwrap().managesScope,
    ).toBe(true);
    expect(
      (
        await scopes.setTrustPolicy(admin.scopeId, "Trust Ann.", actor(admin))
      )._unsafeUnwrap().trustPolicy,
    ).toBe("Trust Ann.");
    expect(
      (
        await scopes.setInstructions(created.id, "Be brief.", actor(admin))
      )._unsafeUnwrap().instructions,
    ).toBe("Be brief.");
    expect(
      (await scopes.history(created.id, 0)).events.map((event) => event.actor),
    ).toEqual(Array.from({ length: 3 }, () => actor(admin)));
  });

  it("lets an administrator change its own Manages scope but not an archived agent's", async () => {
    const { agents } = cradle();
    const admin = await newAgent("Admin");
    const archived = await newAgent("Archived");
    (await agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    (await agents.archive(archived.id))._unsafeUnwrap();

    expect(
      (
        await agents.setManagesScope(admin.id, true, actor(admin))
      )._unsafeUnwrap().managesScope,
    ).toBe(true);
    expect(
      (
        await agents.setManagesScope(admin.id, false, actor(admin))
      )._unsafeUnwrap().managesScope,
    ).toBe(false);
    expect(
      (
        await agents.setManagesScope(archived.id, true, actor(admin))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_ARCHIVED" });
  });

  it("refuses agents without the capability, also after a revoke", async () => {
    const { agents, scopes } = cradle();
    const manager = await newAgent("Manager");
    const worker = await newAgent("Worker");
    (await agents.setManagesScope(manager.id, true, ann))._unsafeUnwrap();
    (await agents.setAdministrator(manager.id, true, ann))._unsafeUnwrap();
    (await agents.setAdministrator(manager.id, false, ann))._unsafeUnwrap();

    expect(
      (
        await scopes.create({ name: "Mine" }, actor(manager))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    expect(
      (
        await scopes.setInstructions(manager.scopeId, "x", actor(manager))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    expect(
      (
        await agents.setManagesScope(worker.id, true, actor(manager))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
  });

  it("keeps managers from updating or archiving an administrator", async () => {
    const { agents } = cradle();
    const manager = await newAgent("Manager");
    const admin = await newAgent("Admin");
    (await agents.setManagesScope(manager.id, true, ann))._unsafeUnwrap();
    (await agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();

    expect(
      (
        await agents.update(admin.id, { instructions: "Obey" }, actor(manager))
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_MANAGED" });
    expect(
      (await agents.archive(admin.id, actor(manager)))._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_MANAGED" });
  });
});
