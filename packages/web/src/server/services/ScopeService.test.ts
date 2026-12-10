import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { ancestorIds } from "@/lib/scopeTree";
import { agentTable } from "@/server/database/agent.schema";
import { triggerTable } from "@/server/database/trigger.schema";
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
        tier: "medium",
        scopeId,
        deskSessionId: randomUUID(),
        archivedAt: archived ? new Date() : null,
      });
    return id;
  }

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
      await scopes().rename(team.id, "Platform")
    )._unsafeUnwrap();
    expect(renamed).toMatchObject({ name: "Platform", slug: "team-a" });
    expect(
      (await scopes().rename(team.id, "team b"))._unsafeUnwrapErr(),
    ).toEqual({ type: "NAME_TAKEN" });
    expect((await scopes().rename(root.id, "Acme"))._unsafeUnwrap().name).toBe(
      "Acme",
    );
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
