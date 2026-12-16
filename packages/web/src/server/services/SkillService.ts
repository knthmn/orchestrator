import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import type { ScopeColor } from "@/definitions/scope.defn";
import {
  SCOPES_GUEST_PATH,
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
  type SkillRef,
  type SkillSaveInput,
  type SkillScope,
  type SkillSummaryDto,
  type UnsavedSkillDto,
  type UnsavedSkillProblem,
  UNSAVED_SKILLS_MAX,
} from "@/definitions/skill.defn";
import { ancestorIds } from "@/lib/scopeTree";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import { violatedConstraint } from "@/server/database/database";
import { scopeTable } from "@/server/database/scope.schema";
import { skillTable } from "@/server/database/skill.schema";
import type { OverlayLayer } from "@/server/machines/Runner";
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

type Deps = Pick<
  Cradle,
  "database" | "dataDir" | "logger" | "runner" | "scopes"
>;

export type SkillError =
  | { type: "SKILL_NOT_FOUND" }
  | { type: "SKILL_EXISTS" }
  | { type: "SKILL_TOO_LARGE" }
  | { type: "INVALID_FILE_PATH" }
  | { type: "SCOPE_NOT_FOUND" };

export const SKILL_SAVE_DELAY_MS = 500;
export const SKILL_SAVE_MAX_WAIT_MS = 5000;

/** A skill that an agent sees, nearest scope first for each name. */
export type VisibleSkill = SkillSummaryDto & {
  inherited: boolean;
  overrides: SkillScope | null;
};

type SummaryRow = {
  id: string;
  scopeId: string;
  scopeSlug: string;
  scopeName: string;
  scopeColor: ScopeColor;
  name: string;
  skillFile: SkillFile | null;
  updatedAt: Date;
  agentId: string | null;
  agentName: string | null;
  userId: string | null;
  userName: string | null;
};

type Unsaved = {
  scopeId: string | null;
  name: string;
  problem: UnsavedSkillProblem;
};

const keyOf = (scopeId: string | null, name: string) =>
  `${scopeId ?? ""}/${name}`;

/**
 * Skills belong to a scope. Each scope's skills are folders in
 * `$DATA_DIR/skills/<scope-id>/`. A machine mounts `/skills` as one view of
 * the folders of its agent's scope and the scopes above it: the nearest scope
 * wins for a name, only the agent's own scope is writable, and a new folder
 * belongs to the agent's own scope.
 */
export class SkillService {
  readonly hostDir: string;
  readonly #stagingDir: string;
  readonly #pending = new Map<
    string,
    {
      scopeId: string;
      name: string;
      agentId: string | null;
      timer: NodeJS.Timeout;
      since: number;
    }
  >();
  readonly #queues = new Map<string, Promise<void>>();
  readonly #unsaved = new Map<string, Unsaved>();
  readonly #layers = new Map<string, OverlayLayer[]>();
  readonly #prepares = new Map<string, number>();
  readonly #rewriting = new Set<string>();
  #started: Promise<void> | undefined;

  constructor(private readonly deps: Deps) {
    this.hostDir = join(deps.dataDir, "skills");
    this.#stagingDir = join(deps.dataDir, "skills-staging");
  }

  scopeDir(scopeId: string): string {
    return join(this.hostDir, scopeId);
  }

  start(): Promise<void> {
    mkdirSync(this.hostDir, { recursive: true });
    this.deps.runner.setSharedMount(SKILLS_GUEST_PATH, {
      layers: (owner) =>
        this.#suspended.has(owner) ? [] : (this.#layers.get(owner) ?? []),
      prepare: (owner) => this.prepare(owner),
      onWrite: (owner, scopeId, path) => {
        const [own] = this.#layers.get(owner) ?? [];
        if (own?.id === scopeId && own.writable) {
          this.markChanged(scopeId, path, owner);
          return;
        }
        const name = path.split("/").find((part) => part !== "");
        if (name !== undefined) void this.#restore(scopeId, name);
      },
      rewriting: (scopeId, name) => this.#rewriting.has(keyOf(scopeId, name)),
    });
    this.deps.runner.setSharedMount(SCOPES_GUEST_PATH, {
      scopes: (owner) =>
        this.deps.scopes.access.use(() => this.#descendantViews(owner)),
      onWrite: (owner, scopeId, path) => {
        this.markChanged(scopeId, path, owner);
      },
      rewriting: (scopeId, name) => this.#rewriting.has(keyOf(scopeId, name)),
    });
    this.#started ??= this.#start().catch((error: unknown) => {
      this.#started = undefined;
      throw error;
    });
    return this.#started;
  }

  /**
   * Sets the folders that the machine of `owner` shows in `/skills`. An
   * agent writes in its own scope; any other owner sees the root read-only.
   */
  async prepare(owner: string): Promise<void> {
    return this.deps.scopes.access.use(() => this.#prepare(owner));
  }
  async #prepare(owner: string) {
    const generation = (this.#prepares.get(owner) ?? 0) + 1;
    this.#prepares.set(owner, generation);
    const agentScope = await this.#agentScope(owner);
    const scopes = await this.deps.scopes.list();
    const root = scopes.find((scope) => scope.parentId === null);
    const chain =
      agentScope === undefined
        ? root === undefined
          ? []
          : [root.id]
        : ancestorIds(scopes, agentScope);
    for (const scopeId of chain) {
      await mkdir(this.scopeDir(scopeId), { recursive: true });
    }
    if (this.#prepares.get(owner) !== generation) return;
    this.#layers.set(
      owner,
      chain.map((scopeId, index) => ({
        id: scopeId,
        hostPath: this.scopeDir(scopeId),
        writable: index === 0 && agentScope !== undefined,
      })),
    );
  }

  readonly #suspended = new Set<string>();
  stageMove(
    agents: { id: string; scopeId: string }[],
    tree: { id: string; parentId: string | null }[],
  ) {
    const replacements = new Map<string, OverlayLayer[]>();
    for (const agent of agents) {
      if (!this.#layers.has(agent.id)) continue;
      replacements.set(
        agent.id,
        ancestorIds(tree, agent.scopeId).map((id, index) => ({
          id,
          hostPath: this.scopeDir(id),
          writable: index === 0,
        })),
      );
      this.#suspended.add(agent.id);
    }
    return (committed: boolean) => {
      for (const [id, layers] of replacements) {
        if (committed) this.#layers.set(id, layers);
        this.#suspended.delete(id);
      }
    };
  }
  async refreshAgent(agentId: string): Promise<void> {
    if (this.#layers.has(agentId)) await this.prepare(agentId);
  }

  async #descendantViews(owner: string) {
    if (!z.uuid().safeParse(owner).success) return [];
    const [agent] = await this.deps.database
      .select({
        scopeId: agentTable.scopeId,
        managesScope: agentTable.managesScope,
        archivedAt: agentTable.archivedAt,
      })
      .from(agentTable)
      .where(eq(agentTable.id, owner));
    if (agent?.managesScope !== true || agent.archivedAt !== null) return [];
    const scopes = await this.deps.scopes.list();
    const byId = new Map(scopes.map((scope) => [scope.id, scope]));
    const children = new Map<string, string[]>();
    for (const scope of scopes) {
      if (scope.parentId === null) continue;
      const siblings = children.get(scope.parentId) ?? [];
      siblings.push(scope.id);
      children.set(scope.parentId, siblings);
    }
    const descendants = [...(children.get(agent.scopeId) ?? [])];
    for (let index = 0; index < descendants.length; index++) {
      const id = descendants[index];
      if (id !== undefined) descendants.push(...(children.get(id) ?? []));
    }
    return descendants.flatMap((id) => {
      const scope = byId.get(id);
      if (scope === undefined) return [];
      const chain: string[] = [];
      let current: typeof scope | undefined = scope;
      while (current !== undefined) {
        chain.push(current.id);
        current =
          current.parentId === null ? undefined : byId.get(current.parentId);
      }
      return [
        {
          slug: scope.slug,
          layers: chain.map((scopeId, index) => ({
            id: scopeId,
            hostPath: this.scopeDir(scopeId),
            writable: index === 0,
          })),
        },
      ];
    });
  }

  async #agentScope(owner: string): Promise<string | undefined> {
    if (!z.uuid().safeParse(owner).success) return undefined;
    const [agent] = await this.deps.database
      .select({ scopeId: agentTable.scopeId })
      .from(agentTable)
      .where(eq(agentTable.id, owner));
    return agent?.scopeId;
  }

  async #start(): Promise<void> {
    const rows = await this.deps.database
      .select({ scopeId: skillTable.scopeId, name: skillTable.name })
      .from(skillTable);
    const scopeIds = new Set(
      (await this.deps.scopes.list()).map((scope) => scope.id),
    );
    const names = new Set(rows.map((row) => row.name));
    const keys = new Set(rows.map((row) => keyOf(row.scopeId, row.name)));
    for (const entry of await readdir(this.hostDir)) {
      const path = join(this.hostDir, entry);
      const stats = await lstat(path).catch(() => undefined);
      if (scopeIds.has(entry) && stats?.isDirectory() === true) {
        for (const name of await readdir(path)) {
          if (!keys.has(keyOf(entry, name))) await this.#restore(entry, name);
        }
      } else if (names.has(entry)) {
        await rm(path, { recursive: true, force: true });
      } else if (
        z.uuid().safeParse(entry).success &&
        stats?.isDirectory() === true &&
        (await readdir(path)).length === 0
      ) {
        await rm(path, { recursive: true, force: true });
      } else {
        this.#setUnsaved(null, entry, "OLD_LAYOUT");
      }
    }
    for (const row of rows) await this.#restore(row.scopeId, row.name);
  }

  #restore(scopeId: string, name: string): Promise<void> {
    const key = keyOf(scopeId, name);
    if (this.#pending.has(key) || this.#queues.has(key)) {
      return Promise.resolve();
    }
    return this.#serialized([key], async () => {
      if (this.#pending.has(key)) return;
      try {
        const files = await this.#files(scopeId, name);
        if (this.#pending.has(key)) return;
        await this.#writeFolder(scopeId, name, files);
      } catch (error) {
        this.deps.logger.error(
          { err: error, scopeId, skill: name },
          "Could not write a skill folder",
        );
      }
    });
  }

  async #writeFolder(
    scopeId: string,
    name: string,
    files: SkillFiles | undefined,
  ): Promise<void> {
    const key = keyOf(scopeId, name);
    this.#rewriting.add(key);
    try {
      await writeSkillFolder(
        join(this.scopeDir(scopeId), name),
        files,
        this.#stagingDir,
      );
    } finally {
      this.#rewriting.delete(key);
    }
  }

  async list(): Promise<SkillSummaryDto[]> {
    const rows = await this.#selectSummaries();
    return rows.map(toSummary);
  }

  /** The skills of a scope and the scopes above it, nearest first per name. */
  async visibleFor(scopeId: string): Promise<VisibleSkill[]> {
    const chain = await this.deps.scopes.ancestorIds(scopeId);
    if (chain.length === 0) return [];
    const rows = await this.#selectSummaries(
      inArray(skillTable.scopeId, chain),
    );
    const byName = new Map<string, SummaryRow[]>();
    for (const row of rows) {
      byName.set(row.name, [...(byName.get(row.name) ?? []), row]);
    }
    return [...byName.values()].flatMap((candidates) => {
      const sorted = candidates.toSorted(
        (a, b) => chain.indexOf(a.scopeId) - chain.indexOf(b.scopeId),
      );
      const [nearest, hidden] = sorted;
      if (nearest === undefined) return [];
      return [
        {
          ...toSummary(nearest),
          inherited: nearest.scopeId !== scopeId,
          overrides: hidden === undefined ? null : scopeOf(hidden),
        },
      ];
    });
  }

  async get(ref: SkillRef): Promise<Result<SkillDto, SkillError>> {
    const scope = await this.deps.scopes.getBySlug(ref.scope);
    if (scope.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    return this.#get(scope.value.id, ref.name);
  }

  async #get(
    scopeId: string,
    name: string,
  ): Promise<Result<SkillDto, SkillError>> {
    const [row] = await this.#selectSummaries(
      and(eq(skillTable.scopeId, scopeId), eq(skillTable.name, name)),
    );
    const files = await this.#files(scopeId, name);
    if (row === undefined || files === undefined) {
      return err({ type: "SKILL_NOT_FOUND" });
    }
    return ok({
      ...toSummary(row),
      files: Object.entries(files)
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

  /** Folders that are not saved, all of them or those of one scope. */
  async unsaved(scopeId?: string): Promise<UnsavedSkillDto[]> {
    const folders = [...this.#unsaved.values()].filter(
      (folder) => scopeId === undefined || folder.scopeId === scopeId,
    );
    const ids = [...new Set(folders.flatMap((folder) => folder.scopeId ?? []))];
    const scopes =
      ids.length === 0
        ? []
        : await this.deps.database
            .select({
              id: scopeTable.id,
              slug: scopeTable.slug,
              name: scopeTable.name,
              color: scopeTable.color,
            })
            .from(scopeTable)
            .where(inArray(scopeTable.id, ids));
    const byId = new Map(scopes.map((scope) => [scope.id, scope]));
    return folders.flatMap((folder): UnsavedSkillDto[] => {
      if (folder.scopeId === null) {
        return [{ scope: null, name: folder.name, problem: folder.problem }];
      }
      const scope = byId.get(folder.scopeId);
      return scope === undefined
        ? []
        : [{ scope, name: folder.name, problem: folder.problem }];
    });
  }

  markChanged(scopeId: string, path: string, agentId: string | null): void {
    const name = path.split("/").find((part) => part !== "");
    if (name === undefined) return;
    const key = keyOf(scopeId, name);
    const pending = this.#pending.get(key);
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
      this.#pending.delete(key);
      void this.saveFromDisk(scopeId, name, agentId);
    }, delay);
    this.#pending.set(key, { scopeId, name, agentId, timer, since });
  }

  saveFromDisk(
    scopeId: string,
    name: string,
    agentId: string | null,
  ): Promise<void> {
    return this.#serialized([keyOf(scopeId, name)], async () => {
      await this.#started?.catch(() => undefined);
      await this.#saveFromDiskSafely(scopeId, name, agentId);
    });
  }

  async #saveFromDiskSafely(
    scopeId: string,
    name: string,
    agentId: string | null,
  ): Promise<void> {
    try {
      await this.#saveFromDisk(scopeId, name, agentId);
    } catch (error) {
      this.#setUnsaved(scopeId, name, "NOT_SAVED");
      this.deps.logger.error(
        { err: error, scopeId, skill: name },
        "Could not save a skill",
      );
    }
  }

  async #saveFromDisk(
    scopeId: string,
    name: string,
    agentId: string | null,
  ): Promise<void> {
    const dir = join(this.scopeDir(scopeId), name);
    const stats = await lstat(dir).catch(() => undefined);
    if (stats !== undefined && !stats.isDirectory()) {
      this.#setUnsaved(scopeId, name, "NOT_A_FOLDER");
      return;
    }
    if (!SkillName.safeParse(name).success) {
      if (stats === undefined) this.#unsaved.delete(keyOf(scopeId, name));
      else this.#setUnsaved(scopeId, name, "INVALID_FOLDER_NAME");
      return;
    }
    const read = await readSkillFolder(dir);
    if (read.isErr()) {
      this.#setUnsaved(scopeId, name, read.error.type);
      return;
    }
    const files = read.value;
    const where = and(
      eq(skillTable.scopeId, scopeId),
      eq(skillTable.name, name),
    );
    if (files === undefined || Object.keys(files).length === 0) {
      await this.deps.database.delete(skillTable).where(where);
      this.#unsaved.delete(keyOf(scopeId, name));
      return;
    }
    const existing = await this.#files(scopeId, name);
    if (existing === undefined || !sameFiles(existing, files)) {
      const author = {
        updatedByAgentId: await this.#agentOrNull(agentId),
        updatedByUserId: null,
      };
      await this.deps.database
        .insert(skillTable)
        .values({ id: randomUUID(), scopeId, name, files, ...author })
        .onConflictDoUpdate({
          target: [skillTable.scopeId, skillTable.name],
          set: { files, ...author, updatedAt: new Date() },
        });
    }
    this.#unsaved.delete(keyOf(scopeId, name));
  }

  #setUnsaved(
    scopeId: string | null,
    name: string,
    problem: UnsavedSkillProblem,
  ): void {
    const key = keyOf(scopeId, name);
    if (this.#unsaved.has(key) || this.#unsaved.size < UNSAVED_SKILLS_MAX) {
      this.#unsaved.set(key, { scopeId, name, problem });
    }
  }

  async create(
    input: SkillCreateInput,
    userId: string,
  ): Promise<Result<SkillDto, SkillError>> {
    const { scopeId, name } = input;
    const scope = await this.deps.scopes.get(scopeId);
    if (scope.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    return this.#serialized([keyOf(scopeId, name)], async () => {
      const files: SkillFiles = {
        [SKILL_FILE]: {
          encoding: "utf8",
          content: skillTemplate(name, input.description),
        },
      };
      const [row] = await this.deps.database
        .insert(skillTable)
        .values({
          id: randomUUID(),
          scopeId,
          name,
          files,
          updatedByAgentId: null,
          updatedByUserId: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (row === undefined) return err({ type: "SKILL_EXISTS" } as const);
      this.#unsaved.delete(keyOf(scopeId, name));
      await this.#writeFolder(scopeId, name, files);
      return this.#get(scopeId, name);
    });
  }

  async save(
    input: SkillSaveInput,
    userId: string,
  ): Promise<Result<SkillDto, SkillError>> {
    const scope = await this.deps.scopes.getBySlug(input.scope);
    if (scope.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const scopeId = scope.value.id;
    const { name } = input;
    return this.#serialized([keyOf(scopeId, name)], async () => {
      const current = await this.#files(scopeId, name);
      if (current === undefined) {
        return err({ type: "SKILL_NOT_FOUND" } as const);
      }
      const files: SkillFiles = {
        ...current,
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
        .where(and(eq(skillTable.scopeId, scopeId), eq(skillTable.name, name)));
      this.#unsaved.delete(keyOf(scopeId, name));
      await this.#writeFolder(scopeId, name, files);
      return this.#get(scopeId, name);
    });
  }

  async delete(ref: SkillRef): Promise<Result<void, SkillError>> {
    const scope = await this.deps.scopes.getBySlug(ref.scope);
    if (scope.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const scopeId = scope.value.id;
    const { name } = ref;
    return this.#serialized([keyOf(scopeId, name)], async () => {
      const deleted = await this.deps.database
        .delete(skillTable)
        .where(and(eq(skillTable.scopeId, scopeId), eq(skillTable.name, name)))
        .returning({ name: skillTable.name });
      if (deleted.length === 0) {
        return err({ type: "SKILL_NOT_FOUND" } as const);
      }
      this.#unsaved.delete(keyOf(scopeId, name));
      await this.#writeFolder(scopeId, name, undefined);
      return ok(undefined);
    });
  }

  /** Moves a skill to another scope, with its folder. */
  async move(
    ref: SkillRef,
    toScopeId: string,
  ): Promise<Result<SkillDto, SkillError>> {
    const from = await this.deps.scopes.getBySlug(ref.scope);
    if (from.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const to = await this.deps.scopes.get(toScopeId);
    if (to.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const fromId = from.value.id;
    const { name } = ref;
    if (fromId === toScopeId) return this.#get(fromId, name);
    const fromKey = keyOf(fromId, name);
    return this.#serialized([fromKey, keyOf(toScopeId, name)], async () => {
      for (const [scopeId, key] of [
        [fromId, fromKey],
        [toScopeId, keyOf(toScopeId, name)],
      ] as const) {
        const pending = this.#pending.get(key);
        if (pending === undefined) continue;
        clearTimeout(pending.timer);
        this.#pending.delete(key);
        await this.#saveFromDiskSafely(scopeId, name, pending.agentId);
      }
      let files: SkillFiles | undefined;
      try {
        const [row] = await this.deps.database
          .update(skillTable)
          .set({ scopeId: toScopeId, updatedAt: new Date() })
          .where(and(eq(skillTable.scopeId, fromId), eq(skillTable.name, name)))
          .returning({ files: skillTable.files });
        files = row?.files;
      } catch (error) {
        if (violatedConstraint(error, "23505") === "skill_scope_name_index") {
          return err({ type: "SKILL_EXISTS" } as const);
        }
        if (violatedConstraint(error, "23503") !== undefined) {
          return err({ type: "SCOPE_NOT_FOUND" } as const);
        }
        throw error;
      }
      if (files === undefined) return err({ type: "SKILL_NOT_FOUND" } as const);
      this.#unsaved.delete(fromKey);
      this.#unsaved.delete(keyOf(toScopeId, name));
      await this.#writeFolder(toScopeId, name, files);
      await this.#writeFolder(fromId, name, undefined);
      return this.#get(toScopeId, name);
    });
  }

  async flush(): Promise<void> {
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    await Promise.all(
      pending.map(({ scopeId, name, agentId, timer }) => {
        clearTimeout(timer);
        return this.saveFromDisk(scopeId, name, agentId);
      }),
    );
    await Promise.all(this.#queues.values());
  }

  async #files(scopeId: string, name: string): Promise<SkillFiles | undefined> {
    const [row] = await this.deps.database
      .select({ files: skillTable.files })
      .from(skillTable)
      .where(and(eq(skillTable.scopeId, scopeId), eq(skillTable.name, name)));
    return row?.files;
  }

  async #agentOrNull(agentId: string | null): Promise<string | null> {
    if (agentId === null || !z.uuid().safeParse(agentId).success) return null;
    const [agent] = await this.deps.database
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(eq(agentTable.id, agentId));
    return agent?.id ?? null;
  }

  #serialized<T>(keys: string[], run: () => Promise<T>): Promise<T> {
    const sorted = [...new Set(keys)].sort();
    const previous = Promise.all(
      sorted.map((key) => this.#queues.get(key) ?? Promise.resolve()),
    );
    const result = previous.then(run);
    const done = result.then(
      () => undefined,
      () => undefined,
    );
    for (const key of sorted) this.#queues.set(key, done);
    void done.then(() => {
      for (const key of sorted) {
        if (this.#queues.get(key) === done) this.#queues.delete(key);
      }
    });
    return result;
  }

  #selectSummaries(where?: SQL) {
    const query = this.deps.database
      .select({
        id: skillTable.id,
        scopeId: skillTable.scopeId,
        scopeSlug: scopeTable.slug,
        scopeName: scopeTable.name,
        scopeColor: scopeTable.color,
        name: skillTable.name,
        skillFile: sql<SkillFile | null>`${skillTable.files} -> ${SKILL_FILE}`,
        updatedAt: skillTable.updatedAt,
        agentId: agentTable.id,
        agentName: agentTable.name,
        userId: userTable.id,
        userName: userTable.name,
      })
      .from(skillTable)
      .innerJoin(scopeTable, eq(scopeTable.id, skillTable.scopeId))
      .leftJoin(agentTable, eq(agentTable.id, skillTable.updatedByAgentId))
      .leftJoin(userTable, eq(userTable.id, skillTable.updatedByUserId))
      .orderBy(asc(skillTable.name), asc(scopeTable.name));
    return where === undefined ? query : query.where(where);
  }
}

function scopeOf(row: SummaryRow): SkillScope {
  return {
    id: row.scopeId,
    slug: row.scopeSlug,
    name: row.scopeName,
    color: row.scopeColor,
  };
}

function toSummary(row: SummaryRow): SkillSummaryDto {
  const info = describeSkill(row.name, row.skillFile ?? undefined);
  return {
    id: row.id,
    scope: scopeOf(row),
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
