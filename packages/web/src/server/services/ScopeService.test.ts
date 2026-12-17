import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import { scopeEventTable } from "@/server/database/scopeEvent.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { newAgentProcess } from "@/server/testAgents";
import { useTestDependencies } from "@/server/testUtils";

const person = { kind: "person" as const, id: "user-1", name: "Ann" };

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

  async function newScope(name: string) {
    const created = await scopes().create({ name }, person);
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

  it("records actor-aware creation, text and manager changes once, newest first", async () => {
    const cradle = newProcess();
    const scope = await newScope("History");
    const id = await newAgent(scope.id);
    (await cradle.agents.setManagesScope(id, true, person))._unsafeUnwrap();
    (await cradle.agents.setManagesScope(id, true, person))._unsafeUnwrap();
    (
      await scopes().setInstructions(scope.id, "Check results.", person)
    )._unsafeUnwrap();
    (
      await scopes().setInstructions(scope.id, "Check results.", person)
    )._unsafeUnwrap();
    (
      await scopes().setTrustPolicy(scope.id, "Verify senders.", person)
    )._unsafeUnwrap();
    const history = await scopes().history(scope.id, 0);
    expect(history.hasMore).toBe(false);
    expect(history.events.map((event) => event.change.kind)).toEqual([
      "trust_policy",
      "instructions",
      "manages",
      "created",
    ]);
    expect(history.events[0]).toMatchObject({
      actor: person,
      change: { previous: "", current: "Verify senders." },
    });
    expect(history.events[1]).toMatchObject({
      actor: person,
      change: { previous: "", current: "Check results." },
    });
    expect(history.events[2]).toMatchObject({
      actor: person,
      change: { agent: { id }, manages: true },
    });
    expect(history.events[2]?.change).not.toHaveProperty("agent.instructions");
    expect((await scopes().history(scope.id, 0)).events).toHaveLength(4);
  });

  it("pages history newest first without losing tied timestamps", async () => {
    const root = await scopes().first();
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

  it("creates General once and reuses it", async () => {
    const [first, second] = await Promise.all([
      scopes().first(),
      scopes().first(),
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      slug: "general",
      name: "General",
    });
    expect(await scopes().list()).toHaveLength(1);
  });

  it("keeps names unique and disambiguates colliding slugs", async () => {
    const team = await newScope("Team A");
    expect(team.slug).toBe("team-a");
    expect((await newScope("Team-A")).slug).toBe("team-a-2");
    expect(
      (await scopes().create({ name: "team a" }, person))._unsafeUnwrapErr(),
    ).toEqual({ type: "NAME_TAKEN" });
  });
  it("renames a scope and keeps its slug", async () => {
    const root = await scopes().first();
    const team = await newScope("Team A");
    await newScope("Team B");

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
    const root = await scopes().first();
    expect(root.color).toBe("gray");
    const colors = [];
    for (const name of ["A", "B", "C", "D", "E", "F"]) {
      colors.push((await newScope(name)).color);
    }
    expect(colors).toEqual([
      "violet",
      "pink",
      "teal",
      "olive",
      "sand",
      "violet",
    ]);
    const team = await newScope("Picked");
    const changed = (
      await scopes().update(team.id, { color: "teal" })
    )._unsafeUnwrap();
    expect(changed).toMatchObject({ name: "Picked", color: "teal" });
  });

  it("allows deletion of General but not the last scope", async () => {
    const first = await scopes().first();
    const last = await newScope("Last");
    expect((await scopes().delete(first.id)).isOk()).toBe(true);
    expect((await scopes().delete(last.id))._unsafeUnwrapErr()).toEqual({
      type: "LAST_SCOPE",
    });
    expect(await scopes().first()).toEqual(last);
  });
  it("refuses to delete scopes with active or archived agents", async () => {
    const team = await newScope("Team");
    const staffed = await newScope("Staffed");
    const retired = await newScope("Retired");
    await newAgent(staffed.id);
    await newAgent(retired.id, true);

    for (const scope of [staffed, retired]) {
      expect((await scopes().delete(scope.id))._unsafeUnwrapErr()).toEqual({
        type: "SCOPE_NOT_EMPTY",
      });
    }
    expect((await scopes().delete(team.id)).isOk()).toBe(true);
    expect((await scopes().get(team.id))._unsafeUnwrapErr()).toEqual({
      type: "SCOPE_NOT_FOUND",
    });
  });

  it("removes and logs a deleted scope's secret grants, refuses live triggers and removes deleted triggers", async () => {
    const { secrets, triggers, database } = getContainer().cradle;
    const team = await newScope("Team");
    await newScope("Spare");
    const withSecret = await newScope("Keys");
    const github = (
      await secrets.create({ key: "github", description: "" })
    )._unsafeUnwrap();
    const kent = { kind: "person", id: "user-1", name: "Kent" } as const;
    (
      await secrets.grant(
        github.id,
        [{ kind: "scope", id: withSecret.id }],
        kent,
      )
    )._unsafeUnwrap();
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

    expect((await scopes().delete(withSecret.id, kent)).isOk()).toBe(true);
    expect((await secrets.get(github.id))._unsafeUnwrap().grants).toEqual([]);
    expect(
      (await secrets.history(github.id)).events.map((event) => [
        event.change,
        event.recipient.name,
        event.actor,
      ]),
    ).toEqual([
      ["granted", "Keys", kent],
      ["removed", "Keys", kent],
    ]);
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
    expect(row).toBeUndefined();
  });
});
