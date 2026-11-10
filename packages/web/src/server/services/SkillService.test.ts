import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { isNotNull } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { SKILL_MAX_BYTES, SKILL_MAX_ENTRIES } from "@/definitions/skill.defn";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { skillTable } from "@/server/database/skill.schema";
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

  const skills = () => getContainer().cradle.skills;
  const folder = (name: string) => join(skills().hostDir, name);
  const write = (path: string, content: string | Buffer) => {
    const target = join(skills().hostDir, path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content);
  };
  const mount = () => {
    const runner = getContainer().cradle.runner as TestLocalRunner;
    const shared = runner.sharedMounts.get("/skills");
    const onWrite = shared?.onWrite;
    if (onWrite === undefined) throw new Error("/skills is not mounted");
    return { ...shared, onWrite };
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
    await skills().start();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await skills().flush();
    const { database } = getContainer().cradle;
    await database.delete(skillTable).where(isNotNull(skillTable.name));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    rmSync(skills().hostDir, { recursive: true, force: true });
    mkdirSync(skills().hostDir, { recursive: true });
    for (const folder of skills().unsaved()) {
      await skills().saveFromDisk(folder.name, null);
    }
  });

  it("saves the folder a machine wrote, with the agent that wrote it", async () => {
    const agent = { id: randomUUID(), name: "Web Dev" };
    await getContainer()
      .cradle.database.insert(agentTable)
      .values({
        ...agent,
        slug: "web-dev",
        role: "",
        instructions: "",
        tier: "medium",
        deskSessionId: randomUUID(),
        scopeId: (await getContainer().cradle.scopes.root()).id,
      });
    expect(mount().hostPath).toBe(skills().hostDir);

    vi.useFakeTimers();
    write("deploy/SKILL.md", skillMd("deploy"));
    mount().onWrite(agent.id, "/deploy/SKILL.md");
    mount().onWrite(agent.id, "/deploy");
    expect(await skills().list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(SKILL_SAVE_DELAY_MS);
    await skills().flush();

    expect(await skills().list()).toEqual([
      expect.objectContaining({
        name: "deploy",
        description: "Deploy the web app.",
        problems: [],
        updatedBy: { type: "agent", id: agent.id, name: "Web Dev" },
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
      runner: { ...cradle.runner, setSharedMount },
    });

    const starting = service.start();

    expect(setSharedMount).toHaveBeenCalledWith(
      "/skills",
      expect.objectContaining({ hostPath: skills().hostDir }),
    );
    await starting;
    await skills().start();
  });

  it("saves a skill that keeps changing at least every few seconds", async () => {
    vi.useFakeTimers();
    write("notes/SKILL.md", skillMd("notes"));
    for (let i = 0; i < 20; i++) {
      mount().onWrite("agent-1", "/notes/SKILL.md");
      await vi.advanceTimersByTimeAsync(SKILL_SAVE_DELAY_MS - 100);
    }
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect((await skills().list()).map((skill) => skill.name)).toEqual([
      "notes",
    ]);
  });

  it("saves pending writes on flush, before the delay ends", async () => {
    vi.useFakeTimers();
    write("deploy/SKILL.md", skillMd("deploy"));
    mount().onWrite("agent-1", "/deploy/SKILL.md");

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
    await skills().saveFromDisk("deploy", null);
    write("deploy/SKILL.md", skillMd("deploy", "Deploy to staging."));
    write("deploy/run.sh", "echo hi\n");
    await skills().saveFromDisk("deploy", null);

    const skill = (await skills().get("deploy"))._unsafeUnwrap();
    expect(skill.description).toBe("Deploy to staging.");
    expect(skill.files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "run.sh",
    ]);

    rmSync(folder("deploy"), { recursive: true });
    await skills().saveFromDisk("deploy", null);
    expect(await skills().list()).toEqual([]);
  });

  it("does not write a row when the content did not change", async () => {
    write("deploy/SKILL.md", skillMd("deploy"));
    await skills().saveFromDisk("deploy", null);
    const before = (await skills().get("deploy"))._unsafeUnwrap().updatedAt;
    await skills().saveFromDisk("deploy", null);
    expect((await skills().get("deploy"))._unsafeUnwrap().updatedAt).toEqual(
      before,
    );
  });

  it("saves a skill with a bad SKILL.md and reports the problem", async () => {
    write("deploy/SKILL.md", "no front matter");
    write("other/notes.txt", "x");
    await skills().saveFromDisk("deploy", null);
    await skills().saveFromDisk("other", null);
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
    await skills().saveFromDisk("Bad Name", null);
    await skills().saveFromDisk("huge", null);

    expect(await skills().list()).toEqual([]);
    expect(skills().unsaved()).toEqual([
      { name: "Bad Name", problem: "INVALID_FOLDER_NAME" },
      { name: "huge", problem: "TOO_LARGE" },
    ]);

    rmSync(folder("Bad Name"), { recursive: true });
    rmSync(folder("huge/blob.bin"));
    await skills().saveFromDisk("Bad Name", null);
    await skills().saveFromDisk("huge", null);
    expect(skills().unsaved()).toEqual([]);
    expect((await skills().list()).map((skill) => skill.name)).toEqual([
      "huge",
    ]);
  });

  it("does not save a folder with too many entries, or a loose file", async () => {
    for (let i = 0; i <= SKILL_MAX_ENTRIES; i++)
      write(`many/f${String(i)}`, "");
    write("loose.md", "x");
    await skills().saveFromDisk("many", null);
    await skills().saveFromDisk("loose.md", null);

    expect(await skills().list()).toEqual([]);
    expect(skills().unsaved()).toEqual([
      { name: "many", problem: "TOO_MANY_FILES" },
      { name: "loose.md", problem: "NOT_A_FOLDER" },
    ]);
  });

  it("does not follow symbolic links when it reads a folder", async () => {
    const secret = join(skills().hostDir, "..", `secret-${randomUUID()}`);
    writeFileSync(secret, "host secret");
    write("deploy/SKILL.md", skillMd("deploy"));
    symlinkSync(secret, join(folder("deploy"), "leak.txt"));
    await skills().saveFromDisk("deploy", null);

    const skill = (await skills().get("deploy"))._unsafeUnwrap();
    expect(skill.files.map((file) => file.path)).toEqual(["SKILL.md"]);
    rmSync(secret);
  });

  it("keeps binary files and text with NUL bytes as base64, and writes them back at start", async () => {
    const binary = Buffer.from([0xff, 0xfe, 0x00, 0x01]);
    write("tool/SKILL.md", skillMd("tool"));
    write("tool/bin/data", binary);
    write("tool/nul.txt", "a\0b");
    write("stale/SKILL.md", skillMd("stale"));
    await skills().saveFromDisk("tool", null);
    const files = (await skills().get("tool"))._unsafeUnwrap().files;
    expect(files.map((file) => [file.path, file.encoding])).toEqual([
      ["SKILL.md", "utf8"],
      ["bin/data", "base64"],
      ["nul.txt", "base64"],
    ]);
    rmSync(skills().hostDir, { recursive: true, force: true });
    mkdirSync(join(skills().hostDir, "stale"), { recursive: true });

    await new SkillService(getContainer().cradle).start();

    expect(readFileSync(join(folder("tool"), "bin/data"))).toEqual(binary);
    expect(readFileSync(join(folder("tool"), "nul.txt"), "utf8")).toBe("a\0b");
    expect(existsSync(folder("stale"))).toBe(false);
  });

  it("creates, saves and deletes a skill from the dashboard", async () => {
    const created = await skills().create(
      { name: "deploy", description: "Deploy the web app." },
      userId,
    );
    expect(created._unsafeUnwrap()).toMatchObject({
      description: "Deploy the web app.",
      problems: [],
      updatedBy: { type: "user", id: userId, name: "Ann" },
    });
    expect(
      (
        await skills().create({ name: "deploy", description: "Again." }, userId)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "SKILL_EXISTS" });

    write("deploy/image.bin", Buffer.from([0xff]));
    write("deploy/run.sh", "echo hi\n");
    await skills().saveFromDisk("deploy", null);
    const saved = await skills().save(
      {
        name: "deploy",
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

    expect((await skills().delete("deploy")).isOk()).toBe(true);
    expect(existsSync(folder("deploy"))).toBe(false);
    expect((await skills().delete("deploy"))._unsafeUnwrapErr()).toEqual({
      type: "SKILL_NOT_FOUND",
    });
  });

  it("refuses dashboard saves with bad paths or over the size limit", async () => {
    await skills().create({ name: "deploy", description: "Deploy." }, userId);
    const before = readFileSync(join(folder("deploy"), "SKILL.md"), "utf8");

    for (const textFiles of [
      { "../x": "x" },
      { "a/": "x" },
      { a: "x", "a/b": "y" },
      { "SKILL.md/x": "y" },
    ]) {
      expect(
        (
          await skills().save({ name: "deploy", textFiles }, userId)
        )._unsafeUnwrapErr(),
      ).toEqual({ type: "INVALID_FILE_PATH" });
    }
    expect(
      (
        await skills().save(
          {
            name: "deploy",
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
      (await skills().get("deploy"))._unsafeUnwrap().files.map((f) => f.path),
    ).toEqual(["SKILL.md"]);
  });

  it("keeps a dashboard save when a disk save runs at the same time", async () => {
    await skills().create({ name: "deploy", description: "Deploy." }, userId);

    const saving = skills().save(
      {
        name: "deploy",
        textFiles: { "SKILL.md": skillMd("deploy", "From the dashboard.") },
      },
      userId,
    );
    const reading = skills().saveFromDisk("deploy", null);
    await Promise.all([saving, reading]);

    expect((await skills().get("deploy"))._unsafeUnwrap().description).toBe(
      "From the dashboard.",
    );
  });

  it("clears an unsaved folder when the dashboard deletes or creates that skill", async () => {
    write("deploy/SKILL.md", skillMd("deploy"));
    write("deploy/blob.bin", Buffer.alloc(SKILL_MAX_BYTES + 1));
    await skills().saveFromDisk("deploy", null);
    expect(skills().unsaved()).toHaveLength(1);

    rmSync(folder("deploy"), { recursive: true });
    await skills().create({ name: "deploy", description: "Deploy." }, userId);

    expect(skills().unsaved()).toEqual([]);
  });
});
