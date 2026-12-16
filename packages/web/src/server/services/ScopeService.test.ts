import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import type { ScopeDestination } from "@/definitions/scopeMove.defn";
import { ancestorIds } from "@/lib/scopeTree";
import { agentTable } from "@/server/database/agent.schema";
import {
  integrationTable,
  integrationCommandGrantTable,
  integrationObjectTable,
} from "@/server/database/integration.schema";
import { memoryEntryTable } from "@/server/database/memory.schema";
import { scopeEventTable } from "@/server/database/scopeEvent.schema";
import {
  secretTable,
  secretAgentTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import {
  triggerRunTable,
  triggerTable,
  triggerTargetTable,
} from "@/server/database/trigger.schema";
import { newAgentProcess } from "@/server/testAgents";
import { useTestDependencies } from "@/server/testUtils";

describe("ancestorIds", () => {
  it("walks from a scope up to the root", () => {
    const scopes = [
      { id: "root", parentId: null },
      { id: "team", parentId: "root" },
      { id: "project", parentId: "team" },
      { id: "other", parentId: "root" },
    ];
    expect(ancestorIds(scopes, "project")).toEqual(["project", "team", "root"]);
    expect(ancestorIds(scopes, "other")).toEqual(["other", "root"]);
    expect(ancestorIds(scopes, "missing")).toEqual([]);
  });
});

describe("ScopeService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const scopes = () => getContainer().cradle.scopes;
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  const newProcess = () => {
    const process = newAgentProcess(getContainer().cradle);
    processes.push(process);
    return process.cradle;
  };
  afterEach(async () => {
    await Promise.all(processes.splice(0).map((process) => process.close()));
  });

  beforeEach(async () => {
    await nukeAppState();
  });

  async function newScope(parentId: string, name: string) {
    const created = await scopes().create({ parentId, name });
    return created._unsafeUnwrap();
  }

  async function newAgent(scopeId: string, archived = false) {
    const id = randomUUID();
    await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id,
        address: id.replaceAll("-", "").slice(0, 8),
        name: randomUUID(),
        role: "",
        instructions: "",
        scopeId,
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        archivedAt: archived ? new Date() : null,
      });
    return id;
  }

  const person = { kind: "person" as const, id: "1", name: "Alex" };
  async function branch() {
    const root = await scopes().root();
    const old = await newScope(root.id, "Old");
    const dest = await newScope(root.id, "New");
    const project = await newScope(old.id, "Project");
    const child = await newScope(project.id, "Child");
    const agent = await newAgent(child.id, true);
    const input = { scopeId: project.id, parentId: dest.id };
    return {
      root,
      old,
      dest,
      project,
      child,
      agent,
      input,
      db: getContainer().cradle.database,
    };
  }
  async function inspect(input: ScopeDestination) {
    const preview = (await scopes().previewMove(input, person))._unsafeUnwrap();
    return {
      preview,
      confirm: { ...input, review: preview.review, releaseClaims: false },
    };
  }

  it("rejects root, self, descendant, missing and unchanged parents and sibling name conflicts", async () => {
    const { root, old, dest, project, child, input } = await branch();
    for (const pair of [
      { ...input, scopeId: root.id },
      ...[project, child, old, { id: randomUUID() }].map((parent) => ({
        ...input,
        parentId: parent.id,
      })),
    ]) {
      expect(
        (await scopes().previewMove(pair, person))._unsafeUnwrapErr().type,
      ).toBe("INVALID_PARENT");
      expect(
        (
          await scopes().move(
            { ...pair, review: "", releaseClaims: true },
            person,
          )
        )._unsafeUnwrapErr().type,
      ).toBe("INVALID_PARENT");
    }
    const { confirm } = await inspect(input);
    await newScope(dest.id, "PROJECT");
    expect((await scopes().move(confirm, person))._unsafeUnwrapErr().type).toBe(
      "NAME_TAKEN",
    );
  });
  it("moves a branch once and refuses stale reviews, reused confirmations and a competing writer", async () => {
    const { root, old, project, child, input, dest, agent, db } =
      await branch();
    const { confirm } = await inspect(input);
    await scopes().setInstructions(dest.id, "rules");
    expect((await scopes().move(confirm, person))._unsafeUnwrapErr().type).toBe(
      "STALE_MOVE",
    );
    const latest = await inspect(input);
    expect(latest.preview.changes).toContainEqual(
      expect.objectContaining({ kind: "instructions", scopeId: child.id }),
    );
    expect(
      (
        await scopes().move(latest.confirm, { ...person, id: "2" })
      )._unsafeUnwrapErr().type,
    ).toBe("STALE_MOVE");
    expect(
      (
        await scopes().access.use(() => scopes().move(latest.confirm, person))
      )._unsafeUnwrapErr().type,
    ).toBe("TREE_BUSY");
    expect((await scopes().history(project.id, 0)).events).toHaveLength(0);
    await newScope(old.id, "Independent scope");
    await db.insert(memoryEntryTable).values({
      id: randomUUID(),
      scopeId: root.id,
      category: "fact",
      content: "Shared update",
    });
    (await scopes().move(latest.confirm, person))._unsafeUnwrap();
    expect((await scopes().move(latest.confirm, person)).isErr()).toBe(true);
    expect((await scopes().get(project.id))._unsafeUnwrap()).toMatchObject({
      parentId: dest.id,
      slug: project.slug,
    });
    expect(await scopes().ancestorIds(child.id)).toContain(dest.id);
    expect(
      await db
        .select({ scopeId: agentTable.scopeId })
        .from(agentTable)
        .where(eq(agentTable.id, agent)),
    ).toEqual([{ scopeId: child.id }]);
    expect((await scopes().history(project.id, 0)).events).toMatchObject([
      {
        actor: person,
        change: {
          kind: "moved",
          previous: { id: old.id },
          current: { id: dest.id },
          released: 0,
        },
      },
    ]);
  });
  it("serializes reciprocal moves", async () => {
    const { old, dest } = await branch();
    const left = await inspect({ scopeId: old.id, parentId: dest.id }),
      right = await inspect({ scopeId: dest.id, parentId: old.id });
    const results = await Promise.all([
      scopes().move(left.confirm, person),
      scopes().move(right.confirm, person),
    ]);
    expect(results.filter((r) => r.isOk())).toHaveLength(1);
    expect(
      (await scopes().ancestorIds(old.id)).length +
        (await scopes().ancestorIds(dest.id)).length,
    ).toBe(5);
  });
  it("blocks pending deliveries to a branch but not unrelated runs", async () => {
    const { root, db, agent, input } = await branch();
    const integrationId = randomUUID(),
      triggerId = randomUUID();
    await db.insert(integrationTable).values({
      id: integrationId,
      scopeId: root.id,
      kind: "github",
      name: "Build",
      authMode: "token",
    });
    await db.insert(triggerTable).values({
      id: triggerId,
      scopeId: root.id,
      kind: "webhook",
      integrationId,
      name: "Events",
      allowedHosts: [],
      createdBy: { type: "user", userId: "1", name: "Alex" },
      failing: false,
    });
    const queue = (id: string) =>
      db.insert(triggerRunTable).values({
        id: randomUUID(),
        triggerId,
        runKey: id,
        status: "pending",
        event: {},
        messages: [{ to: "target", text: "event", agentId: id }],
        log: [],
      });
    await queue(await newAgent(root.id));
    const { preview, confirm } = await inspect(input);
    expect(preview.blockers).toEqual([]);
    await queue(agent);
    expect((await inspect(input)).preview.blockers.map((b) => b.kind)).toEqual([
      "pending",
    ]);
    expect((await scopes().move(confirm, person))._unsafeUnwrapErr().type).toBe(
      "STALE_MOVE",
    );
  });
  it("blocks stranded trigger targets, trigger secrets and archived agent grants without pruning", async () => {
    const { db, input, old, agent, child } = await branch();
    const secretId = randomUUID(),
      outside = randomUUID(),
      inside = randomUUID();
    await db.insert(secretTable).values({
      id: secretId,
      scopeId: old.id,
      key: "key",
      description: "",
      includeChildScopes: true,
    });
    await db.insert(secretAgentTable).values({ secretId, agentId: agent });
    await db
      .insert(secretAgentTable)
      .values({ secretId, agentId: await newAgent(old.id), delegated: true });
    await db.insert(triggerTable).values(
      [outside, inside].map((id) => ({
        id,
        scopeId: id === outside ? old.id : child.id,
        name: id,
        kind: "schedule" as const,
        allowedHosts: [],
        createdBy: { type: "user" as const, userId: "1", name: "Alex" },
        pausedAt: new Date(),
        failing: false,
      })),
    );
    await db
      .insert(triggerTargetTable)
      .values(
        [outside, inside].map((triggerId) => ({ triggerId, agentId: agent })),
      );
    await db.insert(secretTriggerTable).values({ secretId, triggerId: inside });
    const { preview, confirm } = await inspect(input);
    expect(preview.blockers.map((b) => b.kind).sort()).toEqual([
      "agentGrant",
      "target",
      "triggerGrant",
    ]);
    expect((await scopes().move(confirm, person))._unsafeUnwrapErr().type).toBe(
      "MOVE_BLOCKED",
    );
    expect(await db.select().from(triggerTargetTable)).toHaveLength(2);
    expect(await db.select().from(secretAgentTable)).toHaveLength(2);
  });
  it("previews unshadowing, independent native and command reach, and inherited control", async () => {
    const { root, db, old, dest, agent, input, child } = await branch();
    const secretId = randomUUID(),
      integrationId = randomUUID();
    const manager = await newAgent(dest.id);
    await db
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager));
    await scopes().setDefaultAgent(dest.id, manager);
    await db.insert(secretTable).values(
      [root, old].map((s) => ({
        id: s === root ? secretId : randomUUID(),
        scopeId: s.id,
        key: "token",
        value: "hidden",
        description: "",
        includeChildScopes: s === root,
      })),
    );
    await db.insert(secretAgentTable).values({ secretId, agentId: agent });
    await db.insert(integrationTable).values({
      id: integrationId,
      scopeId: dest.id,
      kind: "github",
      name: "Build",
      authMode: "token",
      includeDescendants: true,
    });
    await db
      .insert(integrationCommandGrantTable)
      .values({ integrationId, scopeId: dest.id, includeDescendants: false });
    const { preview, confirm } = await inspect(input);
    const kinds = preview.changes
      .filter((c) => c.scopeId === child.id)
      .map((c) => c.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        "native",
        "manager",
        "default",
        "grant",
        "secret",
      ]),
    );
    expect(kinds).not.toContain("command");
    expect(JSON.stringify(preview)).not.toContain("hidden");
    await db
      .update(integrationCommandGrantTable)
      .set({ includeDescendants: true })
      .where(eq(integrationCommandGrantTable.integrationId, integrationId));
    expect((await scopes().move(confirm, person))._unsafeUnwrapErr().type).toBe(
      "STALE_MOVE",
    );
    expect((await inspect(input)).preview.changes).toContainEqual(
      expect.objectContaining({ kind: "command", agentId: agent }),
    );
  });
  it("rejects stranded connections and command sources, and requires consent for claim release", async () => {
    const { db, input, old, project, agent, child } = await branch();
    const integrationId = randomUUID(),
      personal = randomUUID();
    await db.insert(integrationTable).values([
      {
        id: integrationId,
        scopeId: old.id,
        kind: "github",
        name: "Build",
        authMode: "token",
      },
      {
        id: personal,
        scopeId: old.id,
        agentId: agent,
        kind: "notion",
        name: "Docs",
        authMode: "token",
      },
    ]);
    await db
      .insert(integrationCommandGrantTable)
      .values({ integrationId, scopeId: child.id });
    await db.insert(integrationObjectTable).values([
      { integrationId, scopeId: project.id, objectRef: "a/b" },
      { integrationId, agentId: agent, objectRef: "a/b#1" },
      { integrationId, scopeId: old.id, objectRef: "a/c" },
    ]);
    const blocked = await inspect(input);
    expect(blocked.preview.blockers.map((b) => b.kind).sort()).toEqual([
      "connection",
      "source",
    ]);
    expect(
      (
        await scopes().move({ ...blocked.confirm, releaseClaims: true }, person)
      ).isErr(),
    ).toBe(true);
    await db
      .delete(integrationCommandGrantTable)
      .where(eq(integrationCommandGrantTable.integrationId, integrationId));
    await db.delete(integrationTable).where(eq(integrationTable.id, personal));
    const { preview, confirm } = await inspect(input);
    expect(preview.releases).toHaveLength(2);
    expect((await scopes().move(confirm, person))._unsafeUnwrapErr().type).toBe(
      "MOVE_BLOCKED",
    );
    expect(await db.select().from(integrationObjectTable)).toHaveLength(3);
    (
      await scopes().move({ ...confirm, releaseClaims: true }, person)
    )._unsafeUnwrap();
    expect(await db.select().from(integrationObjectTable)).toMatchObject([
      { objectRef: "a/c" },
    ]);
  });

  it("records actor-aware creation, default and manager changes once, newest first", async () => {
    const cradle = newProcess();
    const person = { kind: "person" as const, id: "test-person", name: "Alex" };
    const root = await scopes().root();
    const scope = (
      await scopes().create(
        { parentId: root.id, name: "History" },
        { actor: person },
      )
    )._unsafeUnwrap();
    const id = await newAgent(scope.id);
    const agent = (await cradle.agents.get(id))._unsafeUnwrap();
    const actor = {
      kind: "agent" as const,
      id,
      name: agent.name,
      address: agent.address,
    };
    (await cradle.agents.setManagesScope(id, true, person))._unsafeUnwrap();
    (await cradle.agents.setManagesScope(id, true, person))._unsafeUnwrap();
    (await scopes().setDefaultAgent(scope.id, id, actor))._unsafeUnwrap();
    (await scopes().setDefaultAgent(scope.id, id, actor))._unsafeUnwrap();
    (await scopes().setDefaultAgent(scope.id, null, person))._unsafeUnwrap();
    const history = await scopes().history(scope.id, 0);
    expect(history.hasMore).toBe(false);
    expect(history.events.map((event) => event.change.kind)).toEqual([
      "default",
      "default",
      "manages",
      "created",
    ]);
    expect(history.events[0]).toMatchObject({
      actor: person,
      change: { current: null, previous: { id } },
    });
    expect(history.events[1]).toMatchObject({
      actor,
      change: { current: { id }, previous: null },
    });
    expect(history.events[2]).toMatchObject({
      actor: person,
      change: { agent: { id }, manages: true },
    });
    expect(history.events[2]?.change).not.toHaveProperty("agent.instructions");
    (
      await scopes().setDefaultAgent(scope.id, randomUUID(), person)
    )._unsafeUnwrapErr();
    expect((await scopes().history(scope.id, 0)).events).toHaveLength(4);
  });

  it("creates an agent with its manager and default setup in one transaction", async () => {
    const cradle = newProcess();
    const root = await scopes().root();
    const scope = await newScope(root.id, "Setup");
    const actor = { kind: "person" as const, id: "test-person", name: "Alex" };
    const id = randomUUID();
    const input = {
      name: "Project Manager",
      role: "Manager",
      instructions: "",
      scopeId: scope.id,
    };
    const agent = (
      await cradle.agents.create(input, {
        id,
        manages: true,
        default: true,
        actor,
      })
    )._unsafeUnwrap();
    expect(agent.managesScope).toBe(true);
    expect((await scopes().get(scope.id))._unsafeUnwrap().defaultAgentId).toBe(
      id,
    );
    expect((await scopes().history(scope.id, 0)).events).toHaveLength(2);
    (
      await cradle.agents.create(input, {
        id,
        manages: true,
        default: true,
        actor,
      })
    )._unsafeUnwrap();
    expect((await scopes().history(scope.id, 0)).events).toHaveLength(2);
  });

  it("serializes concurrent default-agent setup without deadlocking", async () => {
    const cradle = newProcess();
    const root = await scopes().root();
    const scope = await newScope(root.id, "Parallel setup");
    const actor = { kind: "person" as const, id: "person", name: "Ann" };
    const results = await Promise.all(
      ["First", "Second"].map((name) =>
        cradle.agents.create(
          {
            name,
            role: "",
            instructions: "",
            scopeId: scope.id,
          },
          { default: true, actor },
        ),
      ),
    );
    expect(results.every((result) => result.isOk())).toBe(true);
    expect((await scopes().history(scope.id, 0)).events).toHaveLength(2);
  });

  it("revalidates strict-descendant authority at the capability mutation", async () => {
    const cradle = newProcess();
    const root = await scopes().root();
    const scope = await newScope(root.id, "Moved target");
    const callerId = await newAgent(root.id);
    (await cradle.agents.setManagesScope(callerId, true))._unsafeUnwrap();
    const caller = (await cradle.agents.get(callerId))._unsafeUnwrap();
    const actor = {
      kind: "agent" as const,
      id: callerId,
      name: caller.name,
      address: caller.address,
    };
    const targetId = await newAgent(scope.id);
    (await cradle.agents.move(targetId, root.id))._unsafeUnwrap();
    expect(
      (
        await cradle.agents.setManagesScope(targetId, true, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_MANAGED" });
    expect(
      (await cradle.agents.get(targetId))._unsafeUnwrap().managesScope,
    ).toBe(false);
    expect((await scopes().history(root.id, 0)).events).toHaveLength(0);
  });

  it("pages history newest first without losing tied timestamps", async () => {
    const root = await scopes().root();
    const actor = { kind: "person" as const, id: "person", name: "Ann" };
    await getContainer()
      .cradle.database.insert(scopeEventTable)
      .values(
        Array.from({ length: 27 }, () => ({
          id: randomUUID(),
          scopeId: root.id,
          actor,
          change: { kind: "created" as const },
          createdAt: new Date("2026-12-11T10:00:00Z"),
        })),
      );
    const first = await scopes().history(root.id, 0);
    const second = await scopes().history(root.id, 1);
    expect(first.events).toHaveLength(25);
    expect(first.hasMore).toBe(true);
    expect(second.events).toHaveLength(2);
    expect(second.hasMore).toBe(false);
    const ids = [...first.events, ...second.events].map((event) => event.id);
    expect(new Set(ids).size).toBe(27);
    expect(ids).toEqual([...ids].sort().reverse());
  });

  it("orders default and capability locks when the target sorts before the caller", async () => {
    const { agents } = newProcess();
    const root = await scopes().root();
    const scope = await newScope(root.id, "Ordered locks");
    const input = { role: "", instructions: "" };
    const caller = (
      await agents.create(
        { ...input, name: "Ordered caller", scopeId: root.id },
        { id: "ffffffff-0000-4000-8000-000000000001", manages: true },
      )
    )._unsafeUnwrap();
    const target = (
      await agents.create(
        { ...input, name: "Ordered target", scopeId: scope.id },
        { id: "00000000-0000-4000-8000-000000000001", manages: true },
      )
    )._unsafeUnwrap();
    const actor = {
      kind: "agent" as const,
      id: caller.id,
      name: caller.name,
      address: caller.address,
    };
    for (let i = 0; i < 4; i++) {
      (await scopes().setDefaultAgent(scope.id, null))._unsafeUnwrap();
      (await agents.setManagesScope(target.id, true))._unsafeUnwrap();
      const [defaultChange, capabilityChange] = await Promise.all([
        scopes().setDefaultAgent(scope.id, target.id, actor),
        agents.setManagesScope(target.id, false, actor),
      ]);
      expect(defaultChange.isOk()).toBe(true);
      expect(capabilityChange.isOk()).toBe(true);
    }
  });

  it("creates one root and reuses it", async () => {
    const [first, second] = await Promise.all([
      scopes().root(),
      scopes().root(),
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      parentId: null,
      slug: "organization",
      name: "Organization",
    });
    expect(await scopes().list()).toHaveLength(1);
  });

  it("builds a tree with unique slugs and sibling names", async () => {
    const root = await scopes().root();
    const team = await newScope(root.id, "Team A");
    const project = await newScope(team.id, "Web");
    const otherWeb = await newScope(root.id, "Web");

    expect(team).toMatchObject({ parentId: root.id, slug: "team-a" });
    expect(project.slug).toBe("web");
    expect(otherWeb.slug).toBe("web-2");
    expect(
      (
        await scopes().create({ parentId: root.id, name: "team a" })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NAME_TAKEN" });
    expect(
      (
        await scopes().create({ parentId: randomUUID(), name: "Lost" })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_FOUND" });

    expect(await scopes().ancestorIds(project.id)).toEqual([
      project.id,
      team.id,
      root.id,
    ]);
    expect(await scopes().isWithin(project.id, team.id)).toBe(true);
    expect(await scopes().isWithin(otherWeb.id, team.id)).toBe(false);
  });

  it("renames a scope and keeps its slug", async () => {
    const root = await scopes().root();
    const team = await newScope(root.id, "Team A");
    await newScope(root.id, "Team B");

    const renamed = (
      await scopes().update(team.id, { name: "Platform" })
    )._unsafeUnwrap();
    expect(renamed).toMatchObject({ name: "Platform", slug: "team-a" });
    expect(
      (await scopes().update(team.id, { name: "team b" }))._unsafeUnwrapErr(),
    ).toEqual({ type: "NAME_TAKEN" });
    expect(
      (await scopes().update(root.id, { name: "Acme" }))._unsafeUnwrap().name,
    ).toBe("Acme");
  });

  it("gives new scopes the least used color and lets it change", async () => {
    const root = await scopes().root();
    expect(root.color).toBe("gray");
    const colors = [];
    for (const name of ["A", "B", "C", "D", "E", "F"]) {
      colors.push((await newScope(root.id, name)).color);
    }
    expect(colors).toEqual([
      "violet",
      "pink",
      "teal",
      "olive",
      "sand",
      "violet",
    ]);
    const team = await newScope(root.id, "Picked");
    const changed = (
      await scopes().update(team.id, { color: "teal" })
    )._unsafeUnwrap();
    expect(changed).toMatchObject({ name: "Picked", color: "teal" });
  });

  it("deletes only empty scopes and never the root", async () => {
    const root = await scopes().root();
    const team = await newScope(root.id, "Team");
    const project = await newScope(team.id, "Project");
    const staffed = await newScope(root.id, "Staffed");
    const retired = await newScope(root.id, "Retired");
    await newAgent(staffed.id);
    await newAgent(retired.id, true);

    expect((await scopes().delete(root.id))._unsafeUnwrapErr()).toEqual({
      type: "ROOT_IS_PERMANENT",
    });
    for (const scope of [team, staffed, retired]) {
      expect((await scopes().delete(scope.id))._unsafeUnwrapErr()).toEqual({
        type: "SCOPE_NOT_EMPTY",
      });
    }
    expect((await scopes().delete(project.id)).isOk()).toBe(true);
    expect((await scopes().delete(team.id)).isOk()).toBe(true);
    expect((await scopes().get(team.id))._unsafeUnwrapErr()).toEqual({
      type: "SCOPE_NOT_FOUND",
    });
  });

  it("refuses to delete a scope with secrets or live triggers, and moves deleted triggers up", async () => {
    const { secrets, triggers, database } = getContainer().cradle;
    const root = await scopes().root();
    const team = await newScope(root.id, "Team");
    const withSecret = await newScope(root.id, "Keys");
    await secrets.create({
      scopeId: withSecret.id,
      key: "github",
      description: "",
      agentIds: [],
    });
    const dev = await newAgent(team.id);
    const created = (
      await triggers.create(
        {
          scopeId: team.id,
          name: "daily",
          kind: "schedule",
          schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
          webhook: null,
          targetIds: [dev],
          message: "Check",
          handler: null,
          allowedHosts: [],
          secretKeys: [],
        },
        { type: "user", userId: "user-1", name: "Ann" },
      )
    )._unsafeUnwrap();

    expect((await scopes().delete(withSecret.id))._unsafeUnwrapErr()).toEqual({
      type: "SCOPE_NOT_EMPTY",
    });
    expect((await scopes().delete(team.id))._unsafeUnwrapErr()).toEqual({
      type: "SCOPE_NOT_EMPTY",
    });
    (await triggers.delete(created.id))._unsafeUnwrap();
    await database.delete(agentTable).where(eq(agentTable.id, dev));
    expect((await scopes().delete(team.id)).isOk()).toBe(true);
    const [row] = await database
      .select({ scopeId: triggerTable.scopeId })
      .from(triggerTable)
      .where(eq(triggerTable.id, created.id));
    expect(row?.scopeId).toBe(root.id);
  });

  it("sets a default agent from the scope itself, and keeps one on the root", async () => {
    const root = await scopes().root();
    const team = await newScope(root.id, "Team");
    const project = await newScope(team.id, "Project");
    const rootAgent = await newAgent(root.id);
    const teamAgent = await newAgent(team.id);
    const retired = await newAgent(team.id, true);

    expect(
      (await scopes().setDefaultAgent(root.id, rootAgent))._unsafeUnwrap()
        .defaultAgentId,
    ).toBe(rootAgent);
    expect(await scopes().defaultAgentId(project.id)).toBe(rootAgent);
    (await scopes().setDefaultAgent(team.id, teamAgent))._unsafeUnwrap();
    expect(await scopes().defaultAgentId(project.id)).toBe(teamAgent);
    expect((await scopes().defaultFor(teamAgent)).map((row) => row.id)).toEqual(
      [team.id],
    );

    expect(
      (await scopes().setDefaultAgent(team.id, rootAgent))._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_NOT_IN_SCOPE" });
    expect(
      (await scopes().setDefaultAgent(team.id, retired))._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_ARCHIVED" });
    expect(
      (
        await scopes().setDefaultAgent(team.id, randomUUID())
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_NOT_FOUND" });
    expect(
      (await scopes().setDefaultAgent(root.id, null))._unsafeUnwrapErr(),
    ).toEqual({ type: "ROOT_NEEDS_DEFAULT" });
    (await scopes().setDefaultAgent(team.id, null))._unsafeUnwrap();
    expect(await scopes().defaultAgentId(project.id)).toBe(rootAgent);
  });
});
