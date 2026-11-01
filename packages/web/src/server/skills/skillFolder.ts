import { randomUUID } from "node:crypto";
import { constants, type Dirent } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  opendir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import { err, ok, type Result } from "neverthrow";
import { parse as parseYaml } from "yaml";

import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_MAX_BYTES,
  SKILL_MAX_ENTRIES,
  SKILL_PATH_MAX_LENGTH,
  type SkillFile,
  type SkillFiles,
  type SkillProblem,
} from "@/definitions/skill.defn";

type SkillInfo = { description: string; problems: SkillProblem[] };

type SkillFolderError = {
  type: "TOO_LARGE" | "TOO_MANY_FILES" | "INVALID_FILE_PATH";
};

export function describeSkill(
  name: string,
  skillFile: SkillFile | undefined,
): SkillInfo {
  if (skillFile === undefined) {
    return { description: "", problems: ["SKILL_FILE_MISSING"] };
  }
  if (skillFile.encoding !== "utf8") {
    return { description: "", problems: ["SKILL_FILE_NOT_TEXT"] };
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(
    skillFile.content,
  );
  if (match === null) return { description: "", problems: ["NO_FRONT_MATTER"] };
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch {
    return { description: "", problems: ["INVALID_FRONT_MATTER"] };
  }
  const fields = (
    typeof data === "object" && data !== null ? data : {}
  ) as Record<string, unknown>;
  const description =
    typeof fields["description"] === "string"
      ? fields["description"].trim()
      : "";
  const problems: SkillProblem[] = [];
  if (fields["name"] !== name) problems.push("NAME_MISMATCH");
  if (description === "") problems.push("DESCRIPTION_MISSING");
  else if (description.length > SKILL_DESCRIPTION_MAX_LENGTH) {
    problems.push("DESCRIPTION_TOO_LONG");
  }
  return { description, problems };
}

export function skillTemplate(name: string, description: string): string {
  return [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
    "## Steps",
    "",
    "1. ",
    "",
  ].join("\n");
}

export function isSkillFilePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= SKILL_PATH_MAX_LENGTH &&
    !path.includes("\0") &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}

export function hasPathConflict(paths: readonly string[]): boolean {
  const files = new Set(paths);
  return paths.some((path) => {
    const parts = path.split("/");
    return parts
      .slice(1)
      .some((_, index) => files.has(parts.slice(0, index + 1).join("/")));
  });
}

export function fileSize(file: SkillFile): number {
  return Buffer.byteLength(file.content, file.encoding);
}

export function totalSize(files: SkillFiles): number {
  return Object.values(files).reduce((sum, file) => sum + fileSize(file), 0);
}

export async function readSkillFolder(
  dir: string,
): Promise<Result<SkillFiles | undefined, SkillFolderError>> {
  const stats = await lstat(dir).catch(() => undefined);
  if (stats === undefined || !stats.isDirectory()) return ok(undefined);
  const files: SkillFiles = {};
  let size = 0;
  let count = 0;
  const walk = async (
    relative: string,
  ): Promise<SkillFolderError | undefined> => {
    const entries: Dirent[] = [];
    for await (const entry of await opendir(join(dir, relative))) {
      count += 1;
      if (count > SKILL_MAX_ENTRIES) return { type: "TOO_MANY_FILES" };
      entries.push(entry);
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (!isSkillFilePath(path)) return { type: "INVALID_FILE_PATH" };
      if (entry.isDirectory()) {
        const failed = await walk(path);
        if (failed !== undefined) return failed;
      } else if (entry.isFile()) {
        const data = await readRegularFile(
          join(dir, path),
          SKILL_MAX_BYTES - size,
        );
        if (data === undefined) continue;
        if (data === "TOO_LARGE") return { type: "TOO_LARGE" };
        size += data.byteLength;
        files[path] = encode(data);
      }
    }
    return undefined;
  };
  const failed = await walk("");
  return failed === undefined ? ok(files) : err(failed);
}

async function readRegularFile(
  path: string,
  budget: number,
): Promise<Buffer | "TOO_LARGE" | undefined> {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  ).catch((error: unknown) => {
    if ((error as { code?: string }).code === "ENOENT") return undefined;
    throw error;
  });
  if (handle === undefined) return undefined;
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) return undefined;
    if (stats.size > budget) return "TOO_LARGE";
    const data = await handle.readFile();
    return data.byteLength > budget ? "TOO_LARGE" : data;
  } finally {
    await handle.close();
  }
}

export async function writeSkillFolder(
  dir: string,
  files: SkillFiles | undefined,
  stagingDir: string,
): Promise<void> {
  await mkdir(stagingDir, { recursive: true });
  const old = join(stagingDir, `old-${randomUUID()}`);
  if (files === undefined) {
    await rename(dir, old).catch(() => undefined);
    await rm(old, { recursive: true, force: true });
    return;
  }
  const next = join(stagingDir, `new-${randomUUID()}`);
  try {
    await mkdir(next);
    for (const [path, file] of Object.entries(files)) {
      if (!isSkillFilePath(path)) continue;
      const target = join(next, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, Buffer.from(file.content, file.encoding), {
        flag: "wx",
      });
    }
    await mkdir(dirname(dir), { recursive: true });
    const moved = await rename(dir, old).then(
      () => true,
      () => false,
    );
    await rename(next, dir);
    if (moved) await rm(old, { recursive: true, force: true });
  } finally {
    await rm(next, { recursive: true, force: true });
  }
}

function encode(data: Buffer): SkillFile {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    if (!text.includes("\0")) return { encoding: "utf8", content: text };
  } catch {
    return { encoding: "base64", content: data.toString("base64") };
  }
  return { encoding: "base64", content: data.toString("base64") };
}
