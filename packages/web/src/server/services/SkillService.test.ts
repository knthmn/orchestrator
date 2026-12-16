import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";

import * as gondolin from "@earendil-works/gondolin";
import { eq, isNotNull } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { SKILL_MAX_BYTES, SKILL_MAX_ENTRIES } from "@/definitions/skill.defn";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { skillTable } from "@/server/database/skill.schema";
import { writtenPaths } from "@/server/machines/gondolinDriver";
import { createOverlayProvider } from "@/server/machines/overlayProvider";
import { isOverlayMount, type SharedMount } from "@/server/machines/Runner";
import { createScopeSkillsProvider } from "@/server/machines/scopeSkillsProvider";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import {
  SKILL_SAVE_DELAY_MS,
  SkillService,
} from "@/server/services/SkillService";
import { useTestDependencies } from "@/server/testUtils";

const skillMd = (name: string, description = "Deploy the web app.") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n1. Run it.\n`;

describe("SkillService", () => {
  const { getContainer } = useTestDependencies();
  const userId = randomUUID();

  let rootId = "";
  let projectId = "";
  const rootScope = () => ({
    id: rootId,
    slug: "organization",
    name: "Organization",
    color: "gray",
  });

  const skills = () => getContainer().cradle.skills;
  const folder = (name: string, scopeId = rootId) =>
    join(skills().scopeDir(scopeId), name);
  const write = (path: string, content: string | Buffer, scopeId = rootId) => {
    const target = join(skills().scopeDir(scopeId), path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content);
  };
  const saveDisk = (name: string, scopeId = rootId) =>
    skills().saveFromDisk(scopeId, name, null);
  const ref = (name: string, scope = "organization") => ({ scope, name });
  const mount = () => {
    const runner = getContainer().cradle.runner as TestLocalRunner;
    const shared = runner.sharedMounts.get("/skills");
    if (shared === undefined || !isOverlayMount(shared)) {
      throw new Error("/skills is not mounted");
    }
    return shared;
  };
  const insertAgent = async (scopeId: string, name = "Web Dev") => {
    const id = randomUUID();
    await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        id,
        name,
        address: id.replaceAll("-", "").slice(0, 8),
        role: "",
        instructions: "",
        deskSessionId: randomUUID(),
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        scopeId,
      });
    return id;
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
    rootId = (await scopes.root()).id;
    projectId = (
      await scopes.create({ parentId: rootId, name: "Project", color: "teal" })
    )._unsafeUnwrap().id;
    await skills().start();
  });

  it("updates the prepared layers of a descendant on a scope move", async () => {
    const { scopes } = getContainer().cradle;
    const dest = (
      await scopes.create({ parentId: rootId, name: "Platform" })
    )._unsafeUnwrap();
    const child = (
      await scopes.create({ parentId: projectId, name: "Branch" })
    )._unsafeUnwrap();
    const member = (
      await scopes.create({ parentId: child.id, name: "Member" })
    )._unsafeUnwrap();
    const owner = await insertAgent(member.id, "Branch editor");
    await skills().prepare(owner);
    const layers = () =>
      mount()
        .layers(owner)
        .map((l) => l.id);
    expect(layers()).toEqual([member.id, child.id, projectId, rootId]);
    const person = { kind: "person" as const, id: userId, name: "Ann" },
      input = { scopeId: child.id, parentId: dest.id };
    const { review } = (
      await scopes.previewMove(input, person)
    )._unsafeUnwrap();
    (
      await scopes.move({ ...input, review, releaseClaims: false }, person)
    )._unsafeUnwrap();
    expect(layers()).toEqual([member.id, child.id, dest.id, rootId]);
  });
  it("saves manager writes through descendant mounts with normal validation and authorship", async () => {
    const { database, runner } = getContainer().cradle;
    const owner = await insertAgent(rootId);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, owner));
    const shared = (runner as TestLocalRunner).sharedMounts.get("/scopes");
    if (shared === undefined || !("scopes" in shared))
      throw new Error("/scopes is not mounted");
    const provider = createScopeSkillsProvider(
      gondolin,
      {
        scopes: () => shared.scopes(owner),
        onWrite: (scopeId, path) => {
          shared.onWrite(owner, scopeId, path);
        },
      },
      writtenPaths,
    );
    await provider.mkdir("/project/skills/managed");
    const handle = await provider.open("/project/skills/managed/SKILL.md", "w");
    await handle.writeFile(skillMd("managed"));
    await handle.close();
    await skills().flush();
    const saved = (
      await skills().get(ref("managed", "project"))
    )._unsafeUnwrap();
    expect(saved.updatedBy).toEqual({
      type: "agent",
      id: owner,
      name: "Web Dev",
    });
    expect(saved.scope.id).toBe(projectId);
    await provider.mkdir("/project/skills/invalid_name");
    await skills().flush();
    expect(await skills().unsaved(projectId)).toEqual([
      expect.objectContaining({
        name: "invalid_name",
        problem: "INVALID_FOLDER_NAME",
      }),
    ]);
    await provider.unlink("/project/skills/managed/SKILL.md");
    await provider.rmdir("/project/skills/managed");
    await skills().flush();
    expect((await skills().get(ref("managed", "project"))).isErr()).toBe(true);
  });

  it("exposes only strict descendants for managers and discovers permission and scope changes", async () => {
    const { scopes, database, runner } = getContainer().cradle;
    const owner = await insertAgent(projectId);
    const shared = (runner as TestLocalRunner).sharedMounts.get("/scopes");
    if (shared === undefined || !("scopes" in shared))
      throw new Error("/scopes is not mounted");
    expect(await shared.scopes(owner)).toEqual([]);
    await database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, owner));
    const child = (
      await scopes.create({ parentId: projectId, name: "Mount child" })
    )._unsafeUnwrap();
    const grandchild = (
      await scopes.create({ parentId: child.id, name: "Mount grandchild" })
    )._unsafeUnwrap();
    const sibling = (
      await scopes.create({ parentId: rootId, name: "Mount sibling" })
    )._unsafeUnwrap();
    const views = await shared.scopes(owner);
    expect(views.map((view) => view.slug).toSorted()).toEqual(
      [child.slug, grandchild.slug].toSorted(),
    );
    expect(views.find((view) => view.slug === child.slug)?.layers).toEqual([
      { id: child.id, hostPath: skills().scopeDir(child.id), writable: true },
      {
        id: projectId,
        hostPath: skills().scopeDir(projectId),
        writable: false,
      },
      { id: rootId, hostPath: skills().scopeDir(rootId), writable: false },
    ]);
    await database
      .update(agentTable)
      .set({ managesScope: false })
      .where(eq(agentTable.id, owner));
    expect(await shared.scopes(owner)).toEqual([]);
    expect(await shared.scopes("non-agent")).toEqual([]);
    await scopes.delete(grandchild.id);
    await scopes.delete(child.id);
    await scopes.delete(sibling.id);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await skills().flush();
    const { database } = getContainer().cradle;
    await database.delete(skillTable).where(isNotNull(skillTable.name));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    rmSync(skills().hostDir, { recursive: true, force: true });
    mkdirSync(skills().hostDir, { recursive: true });
    for (const folder of await skills().unsaved()) {
      if (folder.scope !== null) {
        await skills().saveFromDisk(folder.scope.id, folder.name, null);
      }
    }
  });

  it("saves the folder a machine wrote, with the agent that wrote it", async () => {
    const agentId = await insertAgent(rootId);
    await mount().prepare(agentId);

    vi.useFakeTimers();
    write("deploy/SKILL.md", skillMd("deploy"));
    mount().onWrite(agentId, rootId, "/deploy/SKILL.md");
    mount().onWrite(agentId, rootId, "/deploy");
    expect(await skills().list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(SKILL_SAVE_DELAY_MS);
    await skills().flush();

    expect(await skills().list()).toEqual([
      expect.objectContaining({
        name: "deploy",
        scope: rootScope(),
        description: "Deploy the web app.",
        problems: [],
        updatedBy: { type: "agent", id: agentId, name: "Web Dev" },
      }),
    ]);
  });

  it("mounts /skills before it loads the skills", async () => {
    const { cradle } = getContainer();
    const setSharedMount = vi.fn();
    const service = new SkillService({
      database: cradle.database,
      dataDir: cradle.dataDir,
      logger: cradle.logger,
      scopes: cradle.scopes,
      runner: { ...cradle.runner, setSharedMount },
    });

    const starting = service.start();

    const [path, mounted] = setSharedMount.mock.calls[0] as [
      string,
      SharedMount,
    ];
    expect(path).toBe("/skills");
    expect(isOverlayMount(mounted)).toBe(true);
    await starting;
    await skills().start();
  });

  it("shows an agent the folders of its scope and the scopes above it", async () => {
    const agentId = await insertAgent(projectId);
    rmSync(skills().hostDir, { recursive: true, force: true });

    await mount().prepare(agentId);
    await mount().prepare("not-an-agent");

    expect(mount().layers(agentId)).toEqual([
      { id: projectId, hostPath: skills().scopeDir(projectId), writable: true },
      { id: rootId, hostPath: skills().scopeDir(rootId), writable: false },
    ]);
    expect(existsSync(skills().scopeDir(projectId))).toBe(true);
    expect(existsSync(skills().scopeDir(rootId))).toBe(true);
    expect(mount().layers("not-an-agent")).toEqual([
      { id: rootId, hostPath: skills().scopeDir(rootId), writable: false },
    ]);

    await getContainer()
      .cradle.database.update(agentTable)
      .set({ scopeId: rootId })
      .where(eq(agentTable.id, agentId));
    await skills().refreshAgent(agentId);
    expect(mount().layers(agentId)).toEqual([
      { id: rootId, hostPath: skills().scopeDir(rootId), writable: true },
    ]);
  });

  it("does not save, and puts back, writes a machine reports for a scope that is not its own", async () => {
    const agentId = await insertAgent(projectId);
    await mount().prepare(agentId);
    write("deploy/SKILL.md", skillMd("deploy"));

    mount().onWrite(agentId, rootId, "/deploy/SKILL.md");
    await skills().flush();

    expect(await skills().list()).toEqual([]);
    expect(existsSync(folder("deploy"))).toBe(false);
  });

  it("saves the first skill an agent creates in its own scope through the mount", async () => {
    const agentId = await insertAgent(projectId);
    write("deploy/SKILL.md", skillMd("deploy", "Root deploy."));
    await saveDisk("deploy");
    rmSync(skills().scopeDir(projectId), { recursive: true, force: true });
    await mount().prepare(agentId);
    const provider = createOverlayProvider(
      gondolin,
      {
        layers: () => mount().layers(agentId),
        onWrite: (layerId, path) => {
          mount().onWrite(agentId, layerId, path);
        },
      },
      writtenPaths,
    );

    await provider.mkdir("/notes");
    const handle = await provider.open("/notes/SKILL.md", "w");
    await handle.writeFile(skillMd("notes", "Take notes."));
    await handle.close();
    await expect(provider.mkdir("/deploy/x")).rejects.toMatchObject({
      errno: constants.errno.EROFS,
    });
    await skills().flush();

    const visible = await skills().visibleFor(projectId);
    expect(
      visible.map((skill) => [skill.name, skill.scope.slug, skill.inherited]),
    ).toEqual([
      ["deploy", "organization", true],
      ["notes", "project", false],
    ]);
    expect(visible[1]?.updatedBy).toEqual({
      type: "agent",
      id: agentId,
      name: "Web Dev",
    });
  });

  it("saves a skill that keeps changing at least every few seconds", async () => {
    const agentId = await insertAgent(rootId);
    await mount().prepare(agentId);
    vi.useFakeTimers();
    write("notes/SKILL.md", skillMd("notes"));
    for (let i = 0; i < 20; i++) {
      mount().onWrite(agentId, rootId, "/notes/SKILL.md");
      await vi.advanceTimersByTimeAsync(SKILL_SAVE_DELAY_MS - 100);
    }
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect((await skills().list()).map((skill) => skill.name)).toEqual([
      "notes",
    ]);
  });

  it("saves pending writes on flush, before the delay ends", async () => {
    const agentId = await insertAgent(rootId);
    await mount().prepare(agentId);
    vi.useFakeTimers();
    write("deploy/SKILL.md", skillMd("deploy"));
    mount().onWrite(agentId, rootId, "/deploy/SKILL.md");

    await skills().flush();

    expect((await skills().list()).map((skill) => skill.name)).toEqual([
      "deploy",
    ]);
    vi.useRealTimers();
    await new SkillService(getContainer().cradle).start();
    expect(readFileSync(join(folder("deploy"), "SKILL.md"), "utf8")).toBe(
      skillMd("deploy"),
    );
  });

  it("updates and deletes a skill from disk", async () => {
    write("deploy/SKILL.md", skillMd("deploy"));
    await saveDisk("deploy");
    write("deploy/SKILL.md", skillMd("deploy", "Deploy to staging."));
    write("deploy/run.sh", "echo hi\n");
    await saveDisk("deploy");

    const skill = (await skills().get(ref("deploy")))._unsafeUnwrap();
    expect(skill.description).toBe("Deploy to staging.");
    expect(skill.files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "run.sh",
    ]);

    rmSync(folder("deploy"), { recursive: true });
    await saveDisk("deploy");
    expect(await skills().list()).toEqual([]);
  });

  it("does not write a row when the content did not change", async () => {
    write("deploy/SKILL.md", skillMd("deploy"));
    await saveDisk("deploy");
    const before = (await skills().get(ref("deploy")))._unsafeUnwrap()
      .updatedAt;
    await saveDisk("deploy");
    expect(
      (await skills().get(ref("deploy")))._unsafeUnwrap().updatedAt,
    ).toEqual(before);
  });

  it("saves a skill with a bad SKILL.md and reports the problem", async () => {
    write("deploy/SKILL.md", "no front matter");
    write("other/notes.txt", "x");
    await saveDisk("deploy");
    await saveDisk("other");
    expect(await skills().list()).toEqual([
      expect.objectContaining({
        name: "deploy",
        problems: ["NO_FRONT_MATTER"],
      }),
      expect.objectContaining({
        name: "other",
        problems: ["SKILL_FILE_MISSING"],
      }),
    ]);
  });

  it("does not save a folder with a bad name or over the size limit", async () => {
    write("Bad Name/SKILL.md", skillMd("Bad Name"));
    write("huge/SKILL.md", skillMd("huge"));
    write("huge/blob.bin", Buffer.alloc(SKILL_MAX_BYTES + 1));
    await saveDisk("Bad Name");
    await saveDisk("huge");

    expect(await skills().list()).toEqual([]);
    expect(await skills().unsaved()).toEqual([
      { scope: rootScope(), name: "Bad Name", problem: "INVALID_FOLDER_NAME" },
      { scope: rootScope(), name: "huge", problem: "TOO_LARGE" },
    ]);

    rmSync(folder("Bad Name"), { recursive: true });
    rmSync(folder("huge/blob.bin"));
    await saveDisk("Bad Name");
    await saveDisk("huge");
    expect(await skills().unsaved()).toEqual([]);
    expect((await skills().list()).map((skill) => skill.name)).toEqual([
      "huge",
    ]);
  });

  it("does not save a folder with too many entries, or a loose file", async () => {
    for (let i = 0; i <= SKILL_MAX_ENTRIES; i++)
      write(`many/f${String(i)}`, "");
    write("loose.md", "x");
    await saveDisk("many");
    await saveDisk("loose.md");

    expect(await skills().list()).toEqual([]);
    expect(await skills().unsaved()).toEqual([
      { scope: rootScope(), name: "many", problem: "TOO_MANY_FILES" },
      { scope: rootScope(), name: "loose.md", problem: "NOT_A_FOLDER" },
    ]);
  });

  it("does not follow symbolic links when it reads a folder", async () => {
    const secret = join(skills().hostDir, "..", `secret-${randomUUID()}`);
    writeFileSync(secret, "host secret");
    write("deploy/SKILL.md", skillMd("deploy"));
    symlinkSync(secret, join(folder("deploy"), "leak.txt"));
    await saveDisk("deploy");

    const skill = (await skills().get(ref("deploy")))._unsafeUnwrap();
    expect(skill.files.map((file) => file.path)).toEqual(["SKILL.md"]);
    rmSync(secret);
  });

  it("keeps binary files and text with NUL bytes as base64, and writes them back at start", async () => {
    const binary = Buffer.from([0xff, 0xfe, 0x00, 0x01]);
    write("tool/SKILL.md", skillMd("tool"));
    write("tool/bin/data", binary);
    write("tool/nul.txt", "a\0b");
    write("stale/SKILL.md", skillMd("stale"));
    await saveDisk("tool");
    const files = (await skills().get(ref("tool")))._unsafeUnwrap().files;
    expect(files.map((file) => [file.path, file.encoding])).toEqual([
      ["SKILL.md", "utf8"],
      ["bin/data", "base64"],
      ["nul.txt", "base64"],
    ]);
    rmSync(skills().hostDir, { recursive: true, force: true });
    mkdirSync(folder("stale"), { recursive: true });

    await new SkillService(getContainer().cradle).start();

    expect(readFileSync(join(folder("tool"), "bin/data"))).toEqual(binary);
    expect(readFileSync(join(folder("tool"), "nul.txt"), "utf8")).toBe("a\0b");
    expect(existsSync(folder("stale"))).toBe(false);
  });

  it("creates, saves and deletes a skill from the dashboard", async () => {
    const created = await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy the web app." },
      userId,
    );
    expect(created._unsafeUnwrap()).toMatchObject({
      description: "Deploy the web app.",
      problems: [],
      updatedBy: { type: "user", id: userId, name: "Ann" },
    });
    expect(
      (
        await skills().create(
          { scopeId: rootId, name: "deploy", description: "Again." },
          userId,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_EXISTS" });

    write("deploy/image.bin", Buffer.from([0xff]));
    write("deploy/run.sh", "echo hi\n");
    await saveDisk("deploy");
    const saved = await skills().save(
      {
        ...ref("deploy"),
        textFiles: {
          "SKILL.md": skillMd("deploy", "Changed."),
          "notes/a.md": "A",
        },
      },
      userId,
    );
    expect(saved._unsafeUnwrap().files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "image.bin",
      "notes/a.md",
      "run.sh",
    ]);
    expect(readFileSync(join(folder("deploy"), "SKILL.md"), "utf8")).toContain(
      "Changed.",
    );
    expect(readFileSync(join(folder("deploy"), "run.sh"), "utf8")).toBe(
      "echo hi\n",
    );

    expect((await skills().delete(ref("deploy"))).isOk()).toBe(true);
    expect(existsSync(folder("deploy"))).toBe(false);
    expect((await skills().delete(ref("deploy")))._unsafeUnwrapErr()).toEqual({
      type: "SKILL_NOT_FOUND",
    });
  });

  it("refuses dashboard saves with bad paths or over the size limit", async () => {
    await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy." },
      userId,
    );
    const before = readFileSync(join(folder("deploy"), "SKILL.md"), "utf8");

    for (const textFiles of [
      { "../x": "x" },
      { "a/": "x" },
      { a: "x", "a/b": "y" },
      { "SKILL.md/x": "y" },
    ]) {
      expect(
        (
          await skills().save({ ...ref("deploy"), textFiles }, userId)
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "INVALID_FILE_PATH" });
    }
    expect(
      (
        await skills().save(
          {
            ...ref("deploy"),
            textFiles: { "big.txt": "x".repeat(SKILL_MAX_BYTES) },
          },
          userId,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_TOO_LARGE" });

    expect(readFileSync(join(folder("deploy"), "SKILL.md"), "utf8")).toBe(
      before,
    );
    expect(
      (await skills().get(ref("deploy")))
        ._unsafeUnwrap()
        .files.map((f) => f.path),
    ).toEqual(["SKILL.md"]);
  });

  it("keeps a dashboard save when a disk save runs at the same time", async () => {
    await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy." },
      userId,
    );

    const saving = skills().save(
      {
        ...ref("deploy"),
        textFiles: { "SKILL.md": skillMd("deploy", "From the dashboard.") },
      },
      userId,
    );
    const reading = saveDisk("deploy");
    await Promise.all([saving, reading]);

    expect(
      (await skills().get(ref("deploy")))._unsafeUnwrap().description,
    ).toBe("From the dashboard.");
  });

  it("clears an unsaved folder when the dashboard deletes or creates that skill", async () => {
    write("deploy/SKILL.md", skillMd("deploy"));
    write("deploy/blob.bin", Buffer.alloc(SKILL_MAX_BYTES + 1));
    await saveDisk("deploy");
    expect(await skills().unsaved()).toHaveLength(1);

    rmSync(folder("deploy"), { recursive: true });
    await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy." },
      userId,
    );

    expect(await skills().unsaved()).toEqual([]);
  });

  it("keeps one skill per name in each scope, and shows the nearest one", async () => {
    write("deploy/SKILL.md", skillMd("deploy", "Root deploy."));
    write("org/SKILL.md", skillMd("org", "Root only."));
    write("deploy/SKILL.md", skillMd("deploy", "Project deploy."), projectId);
    await saveDisk("deploy");
    await saveDisk("org");
    await saveDisk("deploy", projectId);

    expect(
      (await skills().list()).map((skill) => [skill.name, skill.scope.slug]),
    ).toEqual([
      ["deploy", "organization"],
      ["deploy", "project"],
      ["org", "organization"],
    ]);
    const project = await skills().visibleFor(projectId);
    expect(
      project.map((skill) => ({
        name: skill.name,
        description: skill.description,
        inherited: skill.inherited,
        overrides: skill.overrides?.slug ?? null,
      })),
    ).toEqual([
      {
        name: "deploy",
        description: "Project deploy.",
        inherited: false,
        overrides: "organization",
      },
      {
        name: "org",
        description: "Root only.",
        inherited: true,
        overrides: null,
      },
    ]);
    expect(
      (await skills().visibleFor(rootId)).map((skill) => skill.description),
    ).toEqual(["Root deploy.", "Root only."]);
    expect(
      (await skills().get(ref("deploy", "project")))._unsafeUnwrap()
        .description,
    ).toBe("Project deploy.");
    expect(
      (await skills().get(ref("deploy", "missing")))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
  });

  it("moves a skill and its folder to another scope", async () => {
    await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy." },
      userId,
    );
    write("deploy/run.sh", "echo hi\n");
    await saveDisk("deploy");
    await skills().create(
      { scopeId: projectId, name: "taken", description: "Taken." },
      userId,
    );
    await skills().create(
      { scopeId: rootId, name: "taken", description: "Taken too." },
      userId,
    );

    const moved = await skills().move(ref("deploy"), projectId);

    expect(moved._unsafeUnwrap().scope.slug).toBe("project");
    expect(existsSync(folder("deploy"))).toBe(false);
    expect(
      readFileSync(join(folder("deploy", projectId), "run.sh"), "utf8"),
    ).toBe("echo hi\n");
    expect(
      (await skills().move(ref("taken"), projectId))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_EXISTS" });
    expect(existsSync(folder("taken"))).toBe(true);
    expect(
      (
        await skills().move(ref("deploy", "project"), randomUUID())
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_FOUND" });
    expect(
      (await skills().move(ref("missing"), projectId))._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_NOT_FOUND" });
  });

  it("refuses to create a skill in a scope that does not exist", async () => {
    expect(
      (
        await skills().create(
          { scopeId: randomUUID(), name: "deploy", description: "Deploy." },
          userId,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SCOPE_NOT_FOUND" });
  });

  it("lists the unsaved folders of one scope", async () => {
    write("loose.md", "x", projectId);
    write("Bad/SKILL.md", "x");
    await saveDisk("loose.md", projectId);
    await saveDisk("Bad");

    expect(await skills().unsaved(projectId)).toEqual([
      {
        scope: {
          id: projectId,
          slug: "project",
          name: "Project",
          color: "teal",
        },
        name: "loose.md",
        problem: "NOT_A_FOLDER",
      },
    ]);
    expect(await skills().unsaved()).toHaveLength(2);
  });

  it("moves to the new layout at start, and keeps old folders that were never saved", async () => {
    await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy." },
      userId,
    );
    const old = (name: string) => join(skills().hostDir, name);
    mkdirSync(old("deploy"), { recursive: true });
    writeFileSync(join(old("deploy"), "SKILL.md"), "old copy");
    mkdirSync(old("never-saved"), { recursive: true });
    writeFileSync(join(old("never-saved"), "SKILL.md"), "keep me");
    mkdirSync(join(skills().hostDir, randomUUID()));
    write("stale/SKILL.md", "x", projectId);

    const service = new SkillService(getContainer().cradle);
    await service.start();

    expect(existsSync(old("deploy"))).toBe(false);
    expect(readFileSync(join(folder("deploy"), "SKILL.md"), "utf8")).toContain(
      "name: deploy",
    );
    expect(readFileSync(join(old("never-saved"), "SKILL.md"), "utf8")).toBe(
      "keep me",
    );
    expect(existsSync(folder("stale", projectId))).toBe(false);
    expect(await service.unsaved()).toEqual([
      { scope: null, name: "never-saved", problem: "OLD_LAYOUT" },
    ]);
    rmSync(old("never-saved"), { recursive: true });
    await skills().start();
  });

  it("saves an agent's pending write before it moves the skill, and clears the old unsaved entry", async () => {
    const agentId = await insertAgent(rootId);
    await mount().prepare(agentId);
    await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy." },
      userId,
    );
    write("deploy/blob.bin", Buffer.alloc(SKILL_MAX_BYTES + 1));
    await saveDisk("deploy");
    expect(await skills().unsaved(rootId)).toHaveLength(1);
    rmSync(folder("deploy/blob.bin"));

    vi.useFakeTimers();
    write("deploy/run.sh", "echo hi\n");
    mount().onWrite(agentId, rootId, "/deploy/run.sh");
    const moved = await skills().move(ref("deploy"), projectId);
    vi.useRealTimers();

    expect(moved._unsafeUnwrap().files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "run.sh",
    ]);
    expect(
      readFileSync(join(folder("deploy", projectId), "run.sh"), "utf8"),
    ).toBe("echo hi\n");
    expect(await skills().unsaved()).toEqual([]);
  });

  it("clears the unsaved entry of a folder it moves away", async () => {
    await skills().create(
      { scopeId: rootId, name: "deploy", description: "Deploy." },
      userId,
    );
    write("deploy/blob.bin", Buffer.alloc(SKILL_MAX_BYTES + 1));
    await saveDisk("deploy");
    expect(await skills().unsaved(rootId)).toHaveLength(1);

    (await skills().move(ref("deploy"), projectId))._unsafeUnwrap();

    expect(await skills().unsaved()).toEqual([]);
    expect(existsSync(folder("deploy"))).toBe(false);
  });
});
