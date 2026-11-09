import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import { ancestorIds } from "@/server/services/ScopeService";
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
    await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id: randomUUID(),
        slug: `agent-${randomUUID()}`,
        name: randomUUID(),
        role: "",
        instructions: "",
        tier: "medium",
        scopeId,
        deskSessionId: randomUUID(),
        archivedAt: archived ? new Date() : null,
      });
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
});
