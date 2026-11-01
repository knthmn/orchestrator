import { mkdirSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

import { asc, eq, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import {
  SKILL_FILE,
  SKILLS_GUEST_PATH,
  SKILL_MAX_BYTES,
  SKILL_MAX_ENTRIES,
  type SkillAuthor,
  type SkillCreateInput,
  type SkillDto,
  type SkillFile,
  type SkillFiles,
  SkillName,
  type SkillSaveInput,
  type SkillSummaryDto,
  type UnsavedSkillDto,
  type UnsavedSkillProblem,
  UNSAVED_SKILLS_MAX,
} from "@/definitions/skill.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { skillTable } from "@/server/database/skill.schema";
import {
  describeSkill,
  fileSize,
  hasPathConflict,
  isSkillFilePath,
  readSkillFolder,
  skillTemplate,
  totalSize,
  writeSkillFolder,
} from "@/server/skills/skillFolder";

type Deps = Pick<Cradle, "database" | "dataDir" | "logger" | "runner">;

export type SkillError =
  | { type: "SKILL_NOT_FOUND" }
  | { type: "SKILL_EXISTS" }
  | { type: "SKILL_TOO_LARGE" }
  | { type: "INVALID_FILE_PATH" };

export const SKILL_SAVE_DELAY_MS = 500;
export const SKILL_SAVE_MAX_WAIT_MS = 5000;

type SummaryRow = {
  name: string;
  skillFile: SkillFile | null;
  updatedAt: Date;
  agentId: string | null;
  agentName: string | null;
  userId: string | null;
  userName: string | null;
};

export class SkillService {
  readonly hostDir: string;
  readonly #stagingDir: string;
  readonly #pending = new Map<
    string,
    { agentId: string | null; timer: NodeJS.Timeout; since: number }
  >();
  readonly #queues = new Map<string, Promise<void>>();
  readonly #unsaved = new Map<string, UnsavedSkillProblem>();
  #started: Promise<void> | undefined;

  constructor(private readonly deps: Deps) {
    this.hostDir = join(deps.dataDir, "skills");
    this.#stagingDir = join(deps.dataDir, "skills-staging");
  }

  start(): Promise<void> {
    mkdirSync(this.hostDir, { recursive: true });
    this.deps.runner.setSharedMount(SKILLS_GUEST_PATH, {
      hostPath: this.hostDir,
      onWrite: (owner, path) => {
        this.markChanged(path, owner);
      },
    });
    this.#started ??= this.#start().catch((error: unknown) => {
      this.#started = undefined;
      throw error;
    });
    return this.#started;
  }

  async #start(): Promise<void> {
    const rows = await this.deps.database
      .select({ name: skillTable.name })
      .from(skillTable);
    const names = new Set(rows.map((row) => row.name));
    for (const entry of await readdir(this.hostDir)) {
      if (!names.has(entry)) await this.#restore(entry);
    }
    for (const name of names) await this.#restore(name);
  }

  #restore(name: string): Promise<void> {
    if (this.#pending.has(name) || this.#queues.has(name)) {
      return Promise.resolve();
    }
    return this.#serialized(name, async () => {
      try {
        const [row] = await this.deps.database
          .select({ files: skillTable.files })
          .from(skillTable)
          .where(eq(skillTable.name, name));
        await writeSkillFolder(
          join(this.hostDir, name),
          row?.files,
          this.#stagingDir,
        );
      } catch (error) {
        this.deps.logger.error(
          { err: error, skill: name },
          "Could not write a skill folder",
        );
      }
    });
  }

  async list(): Promise<SkillSummaryDto[]> {
    const rows = await this.#selectSummaries();
    return rows.map(toSummary);
  }

  async get(name: string): Promise<Result<SkillDto, SkillError>> {
    const [row] = await this.#selectSummaries(name);
    const [full] = await this.deps.database
      .select({ files: skillTable.files })
      .from(skillTable)
      .where(eq(skillTable.name, name));
    if (row === undefined || full === undefined) {
      return err({ type: "SKILL_NOT_FOUND" });
    }
    return ok({
      ...toSummary(row),
      files: Object.entries(full.files)
        .sort(([a], [b]) =>
          a === SKILL_FILE ? -1 : b === SKILL_FILE ? 1 : a.localeCompare(b),
        )
        .map(([path, file]) => ({
          path,
          encoding: file.encoding,
          size: fileSize(file),
          text: file.encoding === "utf8" ? file.content : null,
        })),
    });
  }

  unsaved(): UnsavedSkillDto[] {
    return [...this.#unsaved].map(([name, problem]) => ({ name, problem }));
  }

  markChanged(path: string, agentId: string | null): void {
    const name = path.split("/").find((part) => part !== "");
    if (name === undefined) return;
    const pending = this.#pending.get(name);
    if (pending !== undefined) clearTimeout(pending.timer);
    const since = pending?.since ?? Date.now();
    const delay = Math.max(
      0,
      Math.min(
        SKILL_SAVE_DELAY_MS,
        since + SKILL_SAVE_MAX_WAIT_MS - Date.now(),
      ),
    );
    const timer = setTimeout(() => {
      this.#pending.delete(name);
      void this.saveFromDisk(name, agentId);
    }, delay);
    this.#pending.set(name, { agentId, timer, since });
  }

  saveFromDisk(name: string, agentId: string | null): Promise<void> {
    return this.#serialized(name, async () => {
      await this.#started?.catch(() => undefined);
      try {
        await this.#saveFromDisk(name, agentId);
      } catch (error) {
        this.#setUnsaved(name, "NOT_SAVED");
        this.deps.logger.error(
          { err: error, skill: name },
          "Could not save a skill",
        );
      }
    });
  }

  async #saveFromDisk(name: string, agentId: string | null): Promise<void> {
    const dir = join(this.hostDir, name);
    const stats = await lstat(dir).catch(() => undefined);
    if (stats !== undefined && !stats.isDirectory()) {
      this.#setUnsaved(name, "NOT_A_FOLDER");
      return;
    }
    if (!SkillName.safeParse(name).success) {
      if (stats === undefined) this.#unsaved.delete(name);
      else this.#setUnsaved(name, "INVALID_FOLDER_NAME");
      return;
    }
    const read = await readSkillFolder(dir);
    if (read.isErr()) {
      this.#setUnsaved(name, read.error.type);
      return;
    }
    const files = read.value;
    if (files === undefined || Object.keys(files).length === 0) {
      await this.deps.database
        .delete(skillTable)
        .where(eq(skillTable.name, name));
      this.#unsaved.delete(name);
      return;
    }
    const [existing] = await this.deps.database
      .select({ files: skillTable.files })
      .from(skillTable)
      .where(eq(skillTable.name, name));
    if (existing === undefined || !sameFiles(existing.files, files)) {
      const author = {
        updatedByAgentId: await this.#agentOrNull(agentId),
        updatedByUserId: null,
      };
      await this.deps.database
        .insert(skillTable)
        .values({ name, files, ...author })
        .onConflictDoUpdate({
          target: skillTable.name,
          set: { files, ...author, updatedAt: new Date() },
        });
    }
    this.#unsaved.delete(name);
  }

  #setUnsaved(name: string, problem: UnsavedSkillProblem): void {
    if (this.#unsaved.has(name) || this.#unsaved.size < UNSAVED_SKILLS_MAX) {
      this.#unsaved.set(name, problem);
    }
  }

  async create(
    input: SkillCreateInput,
    userId: string,
  ): Promise<Result<SkillDto, SkillError>> {
    return this.#serialized(input.name, async () => {
      const files: SkillFiles = {
        [SKILL_FILE]: {
          encoding: "utf8",
          content: skillTemplate(input.name, input.description),
        },
      };
      const [row] = await this.deps.database
        .insert(skillTable)
        .values({
          name: input.name,
          files,
          updatedByAgentId: null,
          updatedByUserId: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (row === undefined) return err({ type: "SKILL_EXISTS" } as const);
      this.#unsaved.delete(input.name);
      await writeSkillFolder(
        join(this.hostDir, input.name),
        files,
        this.#stagingDir,
      );
      return this.get(input.name);
    });
  }

  async save(
    input: SkillSaveInput,
    userId: string,
  ): Promise<Result<SkillDto, SkillError>> {
    return this.#serialized(input.name, async () => {
      const [row] = await this.deps.database
        .select({ files: skillTable.files })
        .from(skillTable)
        .where(eq(skillTable.name, input.name));
      if (row === undefined) return err({ type: "SKILL_NOT_FOUND" } as const);
      const files: SkillFiles = {
        ...row.files,
        ...Object.fromEntries(
          Object.entries(input.textFiles).map(
            ([path, content]) => [path, { encoding: "utf8", content }] as const,
          ),
        ),
      };
      const paths = Object.keys(files);
      if (!paths.every(isSkillFilePath) || hasPathConflict(paths)) {
        return err({ type: "INVALID_FILE_PATH" } as const);
      }
      if (
        totalSize(files) > SKILL_MAX_BYTES ||
        entryCount(paths) > SKILL_MAX_ENTRIES
      ) {
        return err({ type: "SKILL_TOO_LARGE" } as const);
      }
      await this.deps.database
        .update(skillTable)
        .set({
          files,
          updatedByAgentId: null,
          updatedByUserId: userId,
          updatedAt: new Date(),
        })
        .where(eq(skillTable.name, input.name));
      this.#unsaved.delete(input.name);
      await writeSkillFolder(
        join(this.hostDir, input.name),
        files,
        this.#stagingDir,
      );
      return this.get(input.name);
    });
  }

  async delete(name: string): Promise<Result<void, SkillError>> {
    return this.#serialized(name, async () => {
      const deleted = await this.deps.database
        .delete(skillTable)
        .where(eq(skillTable.name, name))
        .returning({ name: skillTable.name });
      if (deleted.length === 0) {
        return err({ type: "SKILL_NOT_FOUND" } as const);
      }
      this.#unsaved.delete(name);
      await writeSkillFolder(
        join(this.hostDir, name),
        undefined,
        this.#stagingDir,
      );
      return ok(undefined);
    });
  }

  async flush(): Promise<void> {
    const pending = [...this.#pending];
    this.#pending.clear();
    await Promise.all(
      pending.map(([name, { agentId, timer }]) => {
        clearTimeout(timer);
        return this.saveFromDisk(name, agentId);
      }),
    );
    await Promise.all(this.#queues.values());
  }

  async #agentOrNull(agentId: string | null): Promise<string | null> {
    if (agentId === null || !z.uuid().safeParse(agentId).success) return null;
    const [agent] = await this.deps.database
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(eq(agentTable.id, agentId));
    return agent?.id ?? null;
  }

  #serialized<T>(name: string, run: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(name) ?? Promise.resolve();
    const result = previous.then(run);
    const done = result.then(
      () => undefined,
      () => undefined,
    );
    this.#queues.set(name, done);
    void done.then(() => {
      if (this.#queues.get(name) === done) this.#queues.delete(name);
    });
    return result;
  }

  #selectSummaries(name?: string) {
    const query = this.deps.database
      .select({
        name: skillTable.name,
        skillFile: sql<SkillFile | null>`${skillTable.files} -> ${SKILL_FILE}`,
        updatedAt: skillTable.updatedAt,
        agentId: agentTable.id,
        agentName: agentTable.name,
        userId: userTable.id,
        userName: userTable.name,
      })
      .from(skillTable)
      .leftJoin(agentTable, eq(agentTable.id, skillTable.updatedByAgentId))
      .leftJoin(userTable, eq(userTable.id, skillTable.updatedByUserId))
      .orderBy(asc(skillTable.name));
    return name === undefined ? query : query.where(eq(skillTable.name, name));
  }
}

function toSummary(row: SummaryRow): SkillSummaryDto {
  const info = describeSkill(row.name, row.skillFile ?? undefined);
  return {
    name: row.name,
    description: info.description,
    problems: info.problems,
    updatedAt: row.updatedAt,
    updatedBy: author(row),
  };
}

function author(row: SummaryRow): SkillAuthor | null {
  if (row.agentId !== null) {
    return { type: "agent", id: row.agentId, name: row.agentName ?? "" };
  }
  if (row.userId !== null) {
    return { type: "user", id: row.userId, name: row.userName ?? "" };
  }
  return null;
}

function sameFiles(a: SkillFiles, b: SkillFiles): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) =>
      b[key]?.encoding === a[key]?.encoding &&
      b[key]?.content === a[key]?.content,
  );
}

function entryCount(paths: readonly string[]): number {
  const entries = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    parts.forEach((_, index) =>
      entries.add(parts.slice(0, index + 1).join("/")),
    );
  }
  return entries.size;
}
