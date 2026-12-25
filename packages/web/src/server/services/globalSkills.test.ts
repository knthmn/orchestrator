import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";

import * as gondolin from "@earendil-works/gondolin";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { writtenPaths } from "@/server/machines/gondolinDriver";
import { createOverlayProvider } from "@/server/machines/overlayProvider";
import { isOverlayMount } from "@/server/machines/Runner";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { useTestDependencies } from "@/server/testUtils";

const skillMd = (name: string, description = "Cut a release.") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n1. Run it.\n`;

describe("global skills", () => {
  const { getContainer } = useTestDependencies();
  const userId = randomUUID();
  const person = { kind: "person" as const, id: userId, name: "Ann" };
  let releaseId = "";
  let webId = "";
  let billingId = "";

  const skills = () => getContainer().cradle.skills;
  const mount = () => {
    const runner = getContainer().cradle.runner as TestLocalRunner;
    const shared = runner.sharedMounts.get("/skills");
    if (shared === undefined || !isOverlayMount(shared)) {
      throw new Error("/skills is not mounted");
    }
    return shared;
  };
  const insertAgent = async (scopeId: string) => {
    const id = randomUUID();
    await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id,
        name: `Agent ${id.slice(0, 8)}`,
        address: id.replaceAll("-", "").slice(0, 8),
        role: "",
        instructions: "",
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId,
      });
    return id;
  };
  const provider = (agentId: string) =>
    createOverlayProvider(
      gondolin,
      {
        layers: () => mount().layers(agentId),
        onWrite: (layerId, path) => {
          mount().onWrite(agentId, layerId, path);
        },
      },
      writtenPaths,
    );
  const create = async (scopeId: string, name: string) =>
    (
      await skills().create(
        { scopeId, name, description: "Cut a release." },
        userId,
      )
    )._unsafeUnwrap();
  const slug = async (scopeId: string) =>
    (await getContainer().cradle.scopes.get(scopeId))._unsafeUnwrap().slug;

  const holdEnablementQuery = () => {
    const pool = getContainer().cradle.database.$client;
    const query = pool.query.bind(pool);
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const held = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let holding = true;
    const hook = async (...args: unknown[]) => {
      const text =
        typeof args[0] === "string"
          ? args[0]
          : ((args[0] as { text?: string }).text ?? "");
      const result = await (query as (...a: unknown[]) => unknown)(...args);
      if (
        holding &&
        text.includes('from "skill_enablement"') &&
        text.includes('inner join "skill"')
      ) {
        holding = false;
        reached();
        await released;
      }
      return result;
    };
    const spy = vi
      .spyOn(pool, "query")
      .mockImplementation((...args: unknown[]) => hook(...args) as never);
    return {
      held,
      release,
      restore: () => {
        spy.mockRestore();
      },
    };
  };

  beforeAll(async () => {
    await getContainer().cradle.database.insert(userTable).values({
      id: userId,
      name: "Ann",
      email: "ann@example.com",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const { scopes } = getContainer().cradle;
    const scope = async (name: string) =>
      (await scopes.create({ name }, person))._unsafeUnwrap().id;
    releaseId = await scope("Release");
    webId = await scope("Web");
    billingId = await scope("Billing");
    await skills().start();
  });

  it("shows an enabled global skill read-only and keeps other skills of its scope hidden", async () => {
    const release = await slug(releaseId);
    const checklist = await create(releaseId, "checklist");
    await create(releaseId, "private-notes");
    const agentId = await insertAgent(webId);
    await mount().prepare(agentId);

    expect(
      (
        await skills().enable(checklist.id, webId, { userId })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_PUBLISHED" });
    await skills().publish({ scope: release, name: "checklist" }, { userId });
    (await skills().enable(checklist.id, webId, { userId }))._unsafeUnwrap();

    const fs = provider(agentId);
    expect(await fs.readdir("/")).toEqual(["checklist"]);
    const read = await fs.open("/checklist/SKILL.md", "r");
    expect(String(await read.readFile({ encoding: "utf8" }))).toContain(
      "name: checklist",
    );
    await read.close();
    await expect(fs.open("/checklist/SKILL.md", "w")).rejects.toMatchObject({
      errno: constants.errno.EROFS,
    });
    await expect(fs.mkdir("/private-notes")).resolves.toBeUndefined();
    await expect(fs.mkdir("/checklist/x")).rejects.toMatchObject({
      errno: constants.errno.EROFS,
    });

    const visible = await skills().visibleFor(webId);
    expect(
      visible.map((skill) => [skill.name, skill.scope.slug, skill.enabled]),
    ).toEqual([["checklist", release, true]]);
    const [listed] = (await skills().list()).filter(
      (skill) => skill.id === checklist.id,
    );
    expect(listed?.usedBy.map((used) => used.scope.id)).toEqual([webId]);
    expect(listed?.usedBy[0]?.enabledBy).toEqual({
      type: "user",
      id: userId,
      name: "Ann",
    });
  });

  it("lets the owner scope's agents edit a published skill", async () => {
    const release = await slug(releaseId);
    const skill = await create(releaseId, "owner-edit");
    await skills().publish({ scope: release, name: "owner-edit" }, { userId });
    const agentId = await insertAgent(releaseId);
    await mount().prepare(agentId);

    const fs = provider(agentId);
    const handle = await fs.open("/owner-edit/SKILL.md", "w");
    await handle.writeFile(skillMd("owner-edit", "New."));
    await handle.close();
    await skills().flush();

    const updated = (await skills().getGlobal(skill.id))._unsafeUnwrap().skill;
    expect(updated.description).toBe("New.");
    expect(updated.publishedAt).not.toBeNull();
  });

  it("refuses enabling in the owner scope and when the name is taken", async () => {
    const release = await slug(releaseId);
    const web = await slug(webId);
    const deploy = await create(releaseId, "deploy");
    await skills().publish({ scope: release, name: "deploy" }, { userId });
    await create(webId, "deploy");

    expect(
      (
        await skills().enable(deploy.id, releaseId, { userId })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_OWN_SCOPE" });
    expect(
      (await skills().enable(deploy.id, webId, { userId }))._unsafeUnwrapErr(),
    ).toEqual({
      type: "SKILL_NAME_TAKEN",
      data: { scope: web, name: "deploy" },
    });

    const other = await create(billingId, "deploy");
    await skills().publish(
      { scope: await slug(billingId), name: "deploy" },
      { userId },
    );
    const thirdId = (
      await getContainer().cradle.scopes.create({ name: "Third" }, person)
    )._unsafeUnwrap().id;
    (await skills().enable(deploy.id, thirdId, { userId }))._unsafeUnwrap();
    expect(
      (await skills().enable(other.id, thirdId, { userId }))._unsafeUnwrapErr(),
    ).toEqual({
      type: "SKILL_NAME_TAKEN",
      data: { scope: release, name: "deploy" },
    });
    expect(
      (
        await skills().create(
          { scopeId: thirdId, name: "deploy", description: "Mine." },
          userId,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({
      type: "SKILL_NAME_TAKEN",
      data: { scope: release, name: "deploy" },
    });
  });

  it("drops every enablement on unpublish and restores none on publish", async () => {
    const release = await slug(releaseId);
    const ref = { scope: release, name: "rollback" };
    const skill = await create(releaseId, "rollback");
    await skills().publish(ref, { userId });
    (await skills().enable(skill.id, webId, { userId }))._unsafeUnwrap();
    (await skills().enable(skill.id, billingId, { userId }))._unsafeUnwrap();
    const agentId = await insertAgent(webId);
    await mount().prepare(agentId);
    expect(await provider(agentId).readdir("/")).toContain("rollback");

    await skills().unpublish(ref, { userId });
    expect(await provider(agentId).readdir("/")).not.toContain("rollback");
    await skills().publish(ref, { userId });

    const again = (await skills().getGlobal(skill.id))._unsafeUnwrap().skill;
    expect(again.usedBy).toEqual([]);
    expect(
      (await skills().visibleFor(webId)).some(
        (visible) => visible.id === skill.id,
      ),
    ).toBe(false);
  });

  it("keeps enablements on move, except the new owner's own", async () => {
    const release = await slug(releaseId);
    const skill = await create(releaseId, "handover");
    await skills().publish({ scope: release, name: "handover" }, { userId });
    (await skills().enable(skill.id, webId, { userId }))._unsafeUnwrap();
    (await skills().enable(skill.id, billingId, { userId }))._unsafeUnwrap();

    const moved = (
      await skills().move({ scope: release, name: "handover" }, webId, {
        userId,
      })
    )._unsafeUnwrap();

    expect(moved.scope.id).toBe(webId);
    expect(moved.usedBy.map((used) => used.scope.id)).toEqual([billingId]);
    expect(moved.publishedAt).not.toBeNull();
  });

  it("removes a deleted global skill from every scope that used it", async () => {
    const release = await slug(releaseId);
    const ref = { scope: release, name: "gone" };
    const skill = await create(releaseId, "gone");
    await skills().publish(ref, { userId });
    (await skills().enable(skill.id, webId, { userId }))._unsafeUnwrap();
    const agentId = await insertAgent(webId);
    await mount().prepare(agentId);

    (await skills().delete(ref, { userId }))._unsafeUnwrap();

    expect(await provider(agentId).readdir("/")).not.toContain("gone");
    expect(existsSync(join(skills().scopeDir(releaseId), "gone"))).toBe(false);
  });

  it("lists global skills by query and disables them", async () => {
    const release = await slug(releaseId);
    const dir = join(skills().scopeDir(releaseId), "audit-trail");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "SKILL.md"),
      skillMd("audit-trail", "Record who changed what."),
    );
    await skills().saveFromDisk(releaseId, "audit-trail", null);
    await skills().publish({ scope: release, name: "audit-trail" }, { userId });

    const found = await skills().listGlobal("who changed");
    expect(found.map((skill) => skill.name)).toEqual(["audit-trail"]);
    const id = found[0]?.id ?? "";
    (await skills().enable(id, webId, { userId }))._unsafeUnwrap();
    (await skills().disable(id, webId, { userId }))._unsafeUnwrap();
    expect(
      (await skills().disable(id, webId, { userId }))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
  });

  it("hides a published skill that an owner agent deletes, also from a private folder of the same name", async () => {
    const release = await slug(releaseId);
    const skill = await create(releaseId, "secret-plan");
    await skills().publish({ scope: release, name: "secret-plan" }, { userId });
    (await skills().enable(skill.id, webId, { userId }))._unsafeUnwrap();
    const owner = await insertAgent(releaseId);
    const consumer = await insertAgent(webId);
    await mount().prepare(owner);
    await mount().prepare(consumer);
    const consumerFs = provider(consumer);
    expect(await consumerFs.readdir("/")).toContain("secret-plan");

    const ownerFs = provider(owner);
    await ownerFs.unlink("/secret-plan/SKILL.md");
    await ownerFs.rmdir("/secret-plan");
    await skills().flush();
    await ownerFs.mkdir("/secret-plan");
    const handle = await ownerFs.open("/secret-plan/SKILL.md", "w");
    await handle.writeFile(skillMd("secret-plan", "Private."));
    await handle.close();
    await skills().flush();

    expect(await consumerFs.readdir("/")).not.toContain("secret-plan");
    await expect(consumerFs.mkdir("/secret-plan")).resolves.toBeUndefined();
  });

  it("refuses enabling over a local folder and does not save a folder over an enabled skill", async () => {
    const release = await slug(releaseId);
    const skill = await create(releaseId, "lint-rules");
    await skills().publish({ scope: release, name: "lint-rules" }, { userId });
    const thirdId = (
      await getContainer().cradle.scopes.create({ name: "Fourth" }, person)
    )._unsafeUnwrap().id;
    const agentId = await insertAgent(thirdId);
    await mount().prepare(agentId);
    const fs = provider(agentId);
    await fs.mkdir("/lint-rules");
    const handle = await fs.open("/lint-rules/SKILL.md", "w");
    await handle.writeFile(skillMd("lint-rules", "Mine."));
    await handle.close();

    expect(
      (await skills().enable(skill.id, thirdId, { userId }))._unsafeUnwrapErr(),
    ).toMatchObject({ type: "SKILL_NAME_TAKEN" });

    await fs.unlink("/lint-rules/SKILL.md");
    await skills().flush();
    expect(
      (await skills().enable(skill.id, thirdId, { userId }))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FOLDER_TAKEN" });
    await fs.rmdir("/lint-rules");
    await skills().flush();
    (await skills().enable(skill.id, thirdId, { userId }))._unsafeUnwrap();
    const dir = join(skills().scopeDir(thirdId), "lint-rules");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), skillMd("lint-rules", "Mine."));
    await skills().saveFromDisk(thirdId, "lint-rules", null);
    expect(
      (await skills().visibleFor(thirdId)).map((visible) => visible.scope.id),
    ).toEqual([releaseId]);
    expect(await skills().unsaved(thirdId)).toEqual([
      expect.objectContaining({ name: "lint-rules", problem: "NAME_TAKEN" }),
    ]);
    await mount().prepare(agentId);
    const read = await fs.open("/lint-rules/SKILL.md", "r");
    expect(String(await read.readFile({ encoding: "utf8" }))).toContain(
      "Cut a release.",
    );
    await read.close();
  });

  it("enables and disables only for a current manager of the scope", async () => {
    const release = await slug(releaseId);
    const skill = await create(releaseId, "on-call");
    await skills().publish({ scope: release, name: "on-call" }, { userId });
    const agentId = await insertAgent(webId);

    expect(
      (await skills().enable(skill.id, webId, { agentId }))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FORBIDDEN" });
    await getContainer()
      .cradle.database.update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, agentId));
    expect(
      (
        await skills().enable(skill.id, billingId, { agentId })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FORBIDDEN" });
    (await skills().enable(skill.id, webId, { agentId }))._unsafeUnwrap();
    await getContainer()
      .cradle.database.update(agentTable)
      .set({ managesScope: false })
      .where(eq(agentTable.id, agentId));
    expect(
      (await skills().disable(skill.id, webId, { agentId }))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_FORBIDDEN" });
  });

  it("refuses enabling in the owner scope given with an uppercase ID", async () => {
    const release = await slug(releaseId);
    const skill = await create(releaseId, "upper-case");
    await skills().publish({ scope: release, name: "upper-case" }, { userId });
    expect(
      (
        await skills().enable(skill.id, releaseId.toUpperCase(), { userId })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_OWN_SCOPE" });
  });

  it("counts enabled global skills in the scope's skills", async () => {
    const count = async (scopeId: string) =>
      (await getContainer().cradle.scopes.contents()).find(
        (row) => row.scopeId === scopeId,
      )?.skills ?? 0;
    const owner = (
      await getContainer().cradle.scopes.create({ name: "Counted" }, person)
    )._unsafeUnwrap();
    const user = (
      await getContainer().cradle.scopes.create({ name: "Counting" }, person)
    )._unsafeUnwrap();
    const skill = await create(owner.id, "counted");
    await create(user.id, "own-one");
    await skills().publish({ scope: owner.slug, name: "counted" }, { userId });
    expect(await count(user.id)).toBe(1);

    (await skills().enable(skill.id, user.id, { userId }))._unsafeUnwrap();
    expect(await count(user.id)).toBe(2);
    expect(await count(owner.id)).toBe(1);
    await skills().unpublish(
      { scope: owner.slug, name: "counted" },
      { userId },
    );
    expect(await count(user.id)).toBe(1);
  });

  it("lets exactly one of two concurrent enables with the same name win", async () => {
    const other = (
      await getContainer().cradle.scopes.create({ name: "Other" }, person)
    )._unsafeUnwrap();
    const target = (
      await getContainer().cradle.scopes.create({ name: "Target" }, person)
    )._unsafeUnwrap().id;
    const a = await create(releaseId, "twin");
    const b = await create(other.id, "twin");
    await skills().publish(
      { scope: await slug(releaseId), name: "twin" },
      { userId },
    );
    await skills().publish({ scope: other.slug, name: "twin" }, { userId });

    const results = await Promise.all([
      skills().enable(a.id, target, { userId }),
      skills().enable(b.id, target, { userId }),
    ]);

    expect(results.filter((result) => result.isOk())).toHaveLength(1);
    expect(
      (await skills().visibleFor(target)).map((skill) => skill.name),
    ).toEqual(["twin"]);
  });

  it("switches a running machine to the new owner on move and frees the name on disable", async () => {
    const owner = (
      await getContainer().cradle.scopes.create({ name: "Mover" }, person)
    )._unsafeUnwrap();
    const next = (
      await getContainer().cradle.scopes.create({ name: "Next" }, person)
    )._unsafeUnwrap();
    const user = (
      await getContainer().cradle.scopes.create({ name: "User" }, person)
    )._unsafeUnwrap();
    const skill = await create(owner.id, "roaming");
    await skills().publish({ scope: owner.slug, name: "roaming" }, { userId });
    (await skills().enable(skill.id, user.id, { userId }))._unsafeUnwrap();
    const agentId = await insertAgent(user.id);
    await mount().prepare(agentId);
    const fs = provider(agentId);

    (
      await skills().move({ scope: owner.slug, name: "roaming" }, next.id, {
        userId,
      })
    )._unsafeUnwrap();
    expect(
      mount()
        .layers(agentId)
        .map((layer) => layer.id),
    ).toEqual([user.id, next.id]);
    const read = await fs.open("/roaming/SKILL.md", "r");
    expect(String(await read.readFile({ encoding: "utf8" }))).toContain(
      "name: roaming",
    );
    await read.close();

    (await skills().disable(skill.id, user.id, { userId }))._unsafeUnwrap();
    expect(await fs.readdir("/")).not.toContain("roaming");
    await expect(fs.mkdir("/roaming")).resolves.toBeUndefined();
  });

  it("does not install a grant that an unpublish revoked during preparation", async () => {
    const owner = (
      await getContainer().cradle.scopes.create({ name: "Racer" }, person)
    )._unsafeUnwrap();
    const user = (
      await getContainer().cradle.scopes.create({ name: "Racing" }, person)
    )._unsafeUnwrap();
    const skill = await create(owner.id, "racy");
    const ref = { scope: owner.slug, name: "racy" };
    await skills().publish(ref, { userId });
    (await skills().enable(skill.id, user.id, { userId }))._unsafeUnwrap();
    const agentId = await insertAgent(user.id);

    const hold = holdEnablementQuery();
    try {
      const preparing = mount().prepare(agentId);
      await hold.held;
      await skills().unpublish(ref, { userId });
      hold.release();
      await preparing;
    } finally {
      hold.restore();
    }

    expect(
      mount()
        .layers(agentId)
        .map((layer) => layer.id),
    ).toEqual([user.id]);
  });

  it("keeps other enabled skills readable and protected while one is disabled", async () => {
    const owner = (
      await getContainer().cradle.scopes.create({ name: "Keeper" }, person)
    )._unsafeUnwrap();
    const user = (
      await getContainer().cradle.scopes.create({ name: "Kept" }, person)
    )._unsafeUnwrap();
    const first = await create(owner.id, "first-one");
    const second = await create(owner.id, "second-one");
    await skills().publish(
      { scope: owner.slug, name: "first-one" },
      { userId },
    );
    await skills().publish(
      { scope: owner.slug, name: "second-one" },
      { userId },
    );
    (await skills().enable(first.id, user.id, { userId }))._unsafeUnwrap();
    (await skills().enable(second.id, user.id, { userId }))._unsafeUnwrap();
    const agentId = await insertAgent(user.id);
    await mount().prepare(agentId);
    const fs = provider(agentId);

    const hold = holdEnablementQuery();
    try {
      const disabling = skills().disable(first.id, user.id, { userId });
      await hold.held;
      expect(await fs.readdir("/")).toEqual(["second-one"]);
      await expect(fs.mkdir("/second-one")).rejects.toMatchObject({
        errno: constants.errno.EROFS,
      });
      await expect(fs.mkdir("/second-one/x")).rejects.toMatchObject({
        errno: constants.errno.EROFS,
      });
      hold.release();
      (await disabling)._unsafeUnwrap();
    } finally {
      hold.restore();
    }
    expect(await fs.readdir("/")).toEqual(["second-one"]);
  });
});
