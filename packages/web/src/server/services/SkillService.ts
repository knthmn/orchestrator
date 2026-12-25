import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import type { ScopeActor, ScopeColor } from "@/definitions/scope.defn";
import {
  SKILL_FILE,
  SKILLS_GUEST_PATH,
  SKILL_MAX_BYTES,
  SKILL_MAX_ENTRIES,
  type SkillAuthor,
  type SkillCreateInput,
  type SkillDto,
  type SkillEnablementDto,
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
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import {
  type Transaction,
  violatedConstraint,
} from "@/server/database/database";
import { scopeTable } from "@/server/database/scope.schema";
import {
  skillEnablementTable,
  skillTable,
} from "@/server/database/skill.schema";
import type { OverlayLayer } from "@/server/machines/Runner";
import {
  hasAdministration,
  hasScopeAuthority,
} from "@/server/services/scopeAuthority";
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
  | { type: "SKILL_NOT_PUBLISHED" }
  | { type: "SKILL_OWN_SCOPE" }
  | { type: "SKILL_FORBIDDEN" }
  | { type: "SKILL_NAME_TAKEN"; data: { scope: string; name: string } }
  | { type: "SKILL_FOLDER_TAKEN" }
  | { type: "SKILL_TOO_LARGE" }
  | { type: "INVALID_FILE_PATH" }
  | { type: "SCOPE_NOT_FOUND" };

export const SKILL_SAVE_DELAY_MS = 500;
export const SKILL_SAVE_MAX_WAIT_MS = 5000;

export type VisibleSkill = SkillSummaryDto & { enabled: boolean };

export type SkillActor = { agentId: string } | { userId: string };

type SummaryRow = {
  id: string;
  scopeId: string;
  scopeSlug: string;
  scopeName: string;
  scopeColor: ScopeColor;
  name: string;
  skillFile: SkillFile | null;
  updatedAt: Date;
  publishedAt: Date | null;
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
 * `$DATA_DIR/skills/<scope-id>/`. A machine mounts `/skills` as an overlay
 * whose single writable layer is the folder of its agent's scope.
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
  #revision = 0;
  readonly #revoked = new Set<string>();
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
      layers: (owner) => this.#layers.get(owner) ?? [],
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
    this.#started ??= this.#start().catch((error: unknown) => {
      this.#started = undefined;
      throw error;
    });
    return this.#started;
  }

  /**
   * Sets the folders that the machine of `owner` shows in `/skills`: its
   * agent's scope, writable. Any other owner sees no skills.
   */
  async prepare(owner: string): Promise<void> {
    const generation = (this.#prepares.get(owner) ?? 0) + 1;
    this.#prepares.set(owner, generation);
    const revision = this.#revision;
    const agentScope = await this.#agentScope(owner);
    const enabled =
      agentScope === undefined ? [] : await this.#enabledIn(agentScope);
    for (const scopeId of new Set([
      ...(agentScope === undefined ? [] : [agentScope]),
      ...enabled.map((row) => row.scopeId),
    ])) {
      await mkdir(this.scopeDir(scopeId), { recursive: true });
    }
    if (this.#prepares.get(owner) !== generation) return;
    if (this.#revision !== revision) {
      await this.prepare(owner);
      return;
    }
    const shared = new Map<string, Set<string>>();
    for (const row of enabled) {
      const names = shared.get(row.scopeId) ?? new Set<string>();
      names.add(row.name);
      shared.set(row.scopeId, names);
    }
    this.#layers.set(
      owner,
      agentScope === undefined
        ? []
        : [
            {
              id: agentScope,
              hostPath: this.scopeDir(agentScope),
              writable: true,
            },
            ...[...shared].map(([scopeId, names]) => ({
              id: scopeId,
              hostPath: this.scopeDir(scopeId),
              writable: false,
              names,
            })),
          ],
    );
  }

  #revoke(scopeId: string, names: readonly string[], consumer?: string): void {
    this.#revision += 1;
    for (const [owner, layers] of this.#layers) {
      if (consumer !== undefined && layers[0]?.id !== consumer) continue;
      if (!layers.some((layer) => !layer.writable && layer.id === scopeId)) {
        continue;
      }
      this.#revoked.add(owner);
      this.#layers.set(
        owner,
        layers.flatMap((layer) => {
          if (layer.writable || layer.id !== scopeId) return [layer];
          const kept = new Set(
            [...(layer.names ?? [])].filter((name) => !names.includes(name)),
          );
          return kept.size === 0 ? [] : [{ ...layer, names: kept }];
        }),
      );
    }
  }

  async #refreshScopes(scopeIds: readonly string[]): Promise<void> {
    this.#revision += 1;
    const affected = new Set(scopeIds);
    const revoked = new Set(this.#revoked);
    this.#revoked.clear();
    await Promise.all(
      [...this.#layers]
        .filter(
          ([owner, layers]) =>
            revoked.has(owner) ||
            layers.some((layer) => affected.has(layer.id)),
        )
        .map(([owner]) =>
          this.prepare(owner).catch((error: unknown) => {
            this.deps.logger.error(
              { err: error, owner },
              "Could not refresh the skills of a machine",
            );
          }),
        ),
    );
  }

  #enabledIn(scopeId: string) {
    return this.deps.database
      .select({ scopeId: skillTable.scopeId, name: skillTable.name })
      .from(skillEnablementTable)
      .innerJoin(skillTable, eq(skillTable.id, skillEnablementTable.skillId))
      .where(
        and(
          eq(skillEnablementTable.scopeId, scopeId),
          isNotNull(skillTable.publishedAt),
        ),
      );
  }

  /** Applies an agent's new scope to its machine's `/skills` at once. */
  async refreshAgent(agentId: string): Promise<void> {
    if (this.#layers.has(agentId)) await this.prepare(agentId);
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
    return this.#summaries(await this.#selectSummaries());
  }

  async visibleFor(scopeId: string): Promise<VisibleSkill[]> {
    const enabled = this.deps.database
      .select({ id: skillEnablementTable.skillId })
      .from(skillEnablementTable)
      .where(eq(skillEnablementTable.scopeId, scopeId));
    const rows = await this.#selectSummaries(
      or(
        eq(skillTable.scopeId, scopeId),
        and(isNotNull(skillTable.publishedAt), inArray(skillTable.id, enabled)),
      ),
    );
    const summaries = await this.#summaries(rows);
    return summaries.map((skill) => ({
      ...skill,
      enabled: skill.scope.id !== scopeId,
    }));
  }

  async listGlobal(query = ""): Promise<SkillSummaryDto[]> {
    const rows = await this.#selectSummaries(isNotNull(skillTable.publishedAt));
    const needle = query.trim().toLocaleLowerCase();
    const summaries = await this.#summaries(rows);
    return summaries.filter((skill) =>
      `${skill.name}\n${skill.description}`
        .toLocaleLowerCase()
        .includes(needle),
    );
  }

  async getGlobal(
    id: string,
  ): Promise<
    Result<{ skill: SkillSummaryDto; skillFile: SkillFile | null }, SkillError>
  > {
    if (!z.uuid().safeParse(id).success)
      return err({ type: "SKILL_NOT_FOUND" });
    const [row] = await this.#selectSummaries(
      and(eq(skillTable.id, id), isNotNull(skillTable.publishedAt)),
    );
    if (row === undefined) return err({ type: "SKILL_NOT_FOUND" });
    const [skill] = await this.#summaries([row]);
    if (skill === undefined) return err({ type: "SKILL_NOT_FOUND" });
    return ok({ skill, skillFile: row.skillFile });
  }

  async publish(
    ref: SkillRef,
    actor: SkillActor,
  ): Promise<Result<SkillDto, SkillError>> {
    const scope = await this.deps.scopes.getBySlug(ref.scope);
    if (scope.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const found = await this.deps.database.transaction(
      async (tx): Promise<Result<void, SkillError>> => {
        if (!(await administersSkills(tx, actor))) {
          return err({ type: "SKILL_FORBIDDEN" });
        }
        const [row] = await tx
          .update(skillTable)
          .set({
            publishedAt: sql`coalesce(${skillTable.publishedAt}, now())`,
            publishedByUserId: sql`case when ${skillTable.publishedAt} is null then ${"userId" in actor ? actor.userId : null} else ${skillTable.publishedByUserId} end`,
            publishedByAgentId: sql`case when ${skillTable.publishedAt} is null then ${"agentId" in actor ? actor.agentId : null}::uuid else ${skillTable.publishedByAgentId} end`,
          })
          .where(
            and(
              eq(skillTable.scopeId, scope.value.id),
              eq(skillTable.name, ref.name),
            ),
          )
          .returning({ id: skillTable.id });
        return row === undefined ? err({ type: "SKILL_NOT_FOUND" }) : ok();
      },
    );
    if (found.isErr()) return err(found.error);
    return this.#get(scope.value.id, ref.name);
  }

  async unpublish(
    ref: SkillRef,
    actor: SkillActor,
  ): Promise<Result<{ skill: SkillDto; lostBy: string[] }, SkillError>> {
    const scope = await this.deps.scopes.getBySlug(ref.scope);
    if (scope.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const found = await this.deps.database.transaction(
      async (tx): Promise<Result<string[], SkillError>> => {
        if (!(await administersSkills(tx, actor))) {
          return err({ type: "SKILL_FORBIDDEN" });
        }
        const [row] = await tx
          .update(skillTable)
          .set({
            publishedAt: null,
            publishedByUserId: null,
            publishedByAgentId: null,
          })
          .where(
            and(
              eq(skillTable.scopeId, scope.value.id),
              eq(skillTable.name, ref.name),
            ),
          )
          .returning({ id: skillTable.id });
        if (row === undefined) return err({ type: "SKILL_NOT_FOUND" });
        const lostBy = await this.#enabledBy(tx, row.id);
        await tx
          .delete(skillEnablementTable)
          .where(eq(skillEnablementTable.skillId, row.id));
        return ok(lostBy);
      },
    );
    if (found.isErr()) return err(found.error);
    this.#revoke(scope.value.id, [ref.name]);
    await this.#refreshScopes([scope.value.id]);
    const skill = await this.#get(scope.value.id, ref.name);
    return skill.map((value) => ({ skill: value, lostBy: found.value }));
  }

  async enable(
    skillId: string,
    scopeId: string,
    actor: SkillActor,
  ): Promise<Result<void, SkillError>> {
    if (!z.uuid().safeParse(skillId).success) {
      return err({ type: "SKILL_NOT_FOUND" });
    }
    const scope = await this.deps.scopes.get(scopeId);
    if (scope.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const target = scope.value;
    const [named] = await this.deps.database
      .select({ name: skillTable.name })
      .from(skillTable)
      .where(eq(skillTable.id, skillId));
    if (named === undefined) return err({ type: "SKILL_NOT_FOUND" });
    const key = keyOf(target.id, named.name);
    const result = await this.#serialized(
      [key],
      async (): Promise<Result<void, SkillError>> => {
        await this.#flushPending(key);
        const local = await lstat(
          join(this.scopeDir(target.id), named.name),
        ).catch(() => undefined);
        return this.deps.database.transaction(
          async (tx): Promise<Result<void, SkillError>> => {
            if (!(await mayEnable(tx, actor, target.id))) {
              return err({ type: "SKILL_FORBIDDEN" });
            }
            const [skill] = await tx
              .select()
              .from(skillTable)
              .where(eq(skillTable.id, skillId))
              .for("share");
            if (skill === undefined) return err({ type: "SKILL_NOT_FOUND" });
            if (skill.publishedAt === null) {
              return err({ type: "SKILL_NOT_PUBLISHED" });
            }
            if (skill.scopeId === target.id) {
              return err({ type: "SKILL_OWN_SCOPE" });
            }
            const [taken] = await this.#namesIn(
              tx,
              target.id,
              skill.name,
              skillId,
            );
            if (taken !== undefined) {
              return err({ type: "SKILL_NAME_TAKEN", data: taken });
            }
            if (local !== undefined) {
              return err({ type: "SKILL_FOLDER_TAKEN" });
            }
            if (skill.name !== named.name) {
              return err({ type: "SKILL_NOT_FOUND" });
            }
            await tx
              .insert(skillEnablementTable)
              .values({
                scopeId: target.id,
                skillId,
                enabledByAgentId: "agentId" in actor ? actor.agentId : null,
                enabledByUserId: "userId" in actor ? actor.userId : null,
              })
              .onConflictDoNothing();
            return ok(undefined);
          },
        );
      },
    );
    if (result.isOk()) await this.#refreshScopes([target.id]);
    return result;
  }

  async disable(
    skillId: string,
    scopeId: string,
    actor: SkillActor,
  ): Promise<Result<void, SkillError>> {
    if (!z.uuid().safeParse(skillId).success) {
      return err({ type: "SKILL_NOT_FOUND" });
    }
    const scope = await this.deps.scopes.get(scopeId);
    if (scope.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const targetId = scope.value.id;
    const result = await this.deps.database.transaction(
      async (
        tx,
      ): Promise<
        Result<{ scopeId: string; name: string } | undefined, SkillError>
      > => {
        if (!(await mayEnable(tx, actor, targetId))) {
          return err({ type: "SKILL_FORBIDDEN" });
        }
        const deleted = await tx
          .delete(skillEnablementTable)
          .where(
            and(
              eq(skillEnablementTable.skillId, skillId),
              eq(skillEnablementTable.scopeId, targetId),
            ),
          )
          .returning({ skillId: skillEnablementTable.skillId });
        if (deleted.length === 0) return err({ type: "SKILL_NOT_FOUND" });
        const [skill] = await tx
          .select({ scopeId: skillTable.scopeId, name: skillTable.name })
          .from(skillTable)
          .where(eq(skillTable.id, skillId));
        return ok(skill);
      },
    );
    if (result.isOk()) {
      if (result.value !== undefined) {
        this.#revoke(result.value.scopeId, [result.value.name], targetId);
      }
      await this.#refreshScopes([targetId]);
    }
    return result.map(() => undefined);
  }

  async #enabledBy(tx: Transaction, skillId: string): Promise<string[]> {
    const rows = await tx
      .select({ slug: scopeTable.slug })
      .from(skillEnablementTable)
      .innerJoin(scopeTable, eq(scopeTable.id, skillEnablementTable.scopeId))
      .where(eq(skillEnablementTable.skillId, skillId))
      .orderBy(asc(scopeTable.slug))
      .for("update", { of: skillEnablementTable });
    return rows.map((row) => row.slug);
  }

  async #flushPending(key: string): Promise<void> {
    const pending = this.#pending.get(key);
    if (pending === undefined) return;
    clearTimeout(pending.timer);
    this.#pending.delete(key);
    await this.#saveFromDiskSafely(
      pending.scopeId,
      pending.name,
      pending.agentId,
    );
  }

  #namesIn(
    db: Pick<Deps["database"], "select">,
    scopeId: string,
    name: string,
    exceptId?: string,
  ) {
    const enabled = db
      .select({ id: skillEnablementTable.skillId })
      .from(skillEnablementTable)
      .where(eq(skillEnablementTable.scopeId, scopeId));
    return db
      .select({ scope: scopeTable.slug, name: skillTable.name })
      .from(skillTable)
      .innerJoin(scopeTable, eq(scopeTable.id, skillTable.scopeId))
      .where(
        and(
          eq(skillTable.name, name),
          exceptId === undefined ? undefined : ne(skillTable.id, exceptId),
          or(
            eq(skillTable.scopeId, scopeId),
            and(
              isNotNull(skillTable.publishedAt),
              inArray(skillTable.id, enabled),
            ),
          ),
        ),
      );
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
    const [summary] = await this.#summaries([row]);
    if (summary === undefined) return err({ type: "SKILL_NOT_FOUND" });
    return ok({
      ...summary,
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
      const deleted = await this.deps.database
        .delete(skillTable)
        .where(where)
        .returning({ publishedAt: skillTable.publishedAt });
      this.#unsaved.delete(keyOf(scopeId, name));
      if (deleted.some((row) => row.publishedAt !== null)) {
        this.#revoke(scopeId, [name]);
        await this.#refreshScopes([scopeId]);
      }
      return;
    }
    const existing = await this.#files(scopeId, name);
    if (existing === undefined) {
      const [taken] = await this.#namesIn(this.deps.database, scopeId, name);
      if (taken !== undefined) {
        this.#setUnsaved(scopeId, name, "NAME_TAKEN");
        return;
      }
    }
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
    const scope = await this.deps.scopes.get(input.scopeId);
    if (scope.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const scopeId = scope.value.id;
    const { name } = input;
    return this.#serialized([keyOf(scopeId, name)], async () => {
      const [taken] = await this.#namesIn(this.deps.database, scopeId, name);
      if (taken !== undefined) {
        return err(
          taken.scope === scope.value.slug
            ? ({ type: "SKILL_EXISTS" } as const)
            : ({ type: "SKILL_NAME_TAKEN", data: taken } as const),
        );
      }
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
    actor: SkillActor,
    options: { create?: boolean } = {},
  ): Promise<Result<SkillDto, SkillError>> {
    const scope = await this.deps.scopes.getBySlug(input.scope);
    if (scope.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const scopeId = scope.value.id;
    const { name } = input;
    if (!SkillName.safeParse(name).success) {
      return err({ type: "SKILL_NOT_FOUND" });
    }
    return this.#serialized([keyOf(scopeId, name)], async () => {
      await this.#flushPending(keyOf(scopeId, name));
      const current = await this.#files(scopeId, name);
      if (current === undefined && options.create !== true) {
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
      const author = {
        updatedByAgentId: "agentId" in actor ? actor.agentId : null,
        updatedByUserId: "userId" in actor ? actor.userId : null,
      };
      const saved = await this.deps.database.transaction(
        async (tx): Promise<Result<void, SkillError>> => {
          if (!(await administersSkills(tx, actor))) {
            return err({ type: "SKILL_FORBIDDEN" });
          }
          if (current === undefined) {
            if (files[SKILL_FILE] === undefined) {
              return err({ type: "INVALID_FILE_PATH" });
            }
            const [taken] = await this.#namesIn(tx, scopeId, name);
            if (taken !== undefined) {
              return err(
                taken.scope === scope.value.slug
                  ? { type: "SKILL_EXISTS" }
                  : { type: "SKILL_NAME_TAKEN", data: taken },
              );
            }
            const [row] = await tx
              .insert(skillTable)
              .values({ id: randomUUID(), scopeId, name, files, ...author })
              .onConflictDoNothing()
              .returning({ id: skillTable.id });
            return row === undefined ? err({ type: "SKILL_EXISTS" }) : ok();
          }
          const [row] = await tx
            .update(skillTable)
            .set({ files, ...author, updatedAt: new Date() })
            .where(
              and(eq(skillTable.scopeId, scopeId), eq(skillTable.name, name)),
            )
            .returning({ id: skillTable.id });
          return row === undefined ? err({ type: "SKILL_NOT_FOUND" }) : ok();
        },
      );
      if (saved.isErr()) return err(saved.error);
      this.#unsaved.delete(keyOf(scopeId, name));
      await this.#writeFolder(scopeId, name, files);
      if (current === undefined) await this.#refreshScopes([scopeId]);
      return this.#get(scopeId, name);
    });
  }

  async delete(
    ref: SkillRef,
    actor: SkillActor,
  ): Promise<Result<{ lostBy: string[] }, SkillError>> {
    const scope = await this.deps.scopes.getBySlug(ref.scope);
    if (scope.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const scopeId = scope.value.id;
    const { name } = ref;
    return this.#serialized([keyOf(scopeId, name)], async () => {
      const deleted = await this.deps.database.transaction(
        async (tx): Promise<Result<string[], SkillError>> => {
          if (!(await administersSkills(tx, actor))) {
            return err({ type: "SKILL_FORBIDDEN" });
          }
          const [row] = await tx
            .select({ id: skillTable.id })
            .from(skillTable)
            .where(
              and(eq(skillTable.scopeId, scopeId), eq(skillTable.name, name)),
            )
            .for("update");
          if (row === undefined) return err({ type: "SKILL_NOT_FOUND" });
          const lostBy = await this.#enabledBy(tx, row.id);
          await tx.delete(skillTable).where(eq(skillTable.id, row.id));
          return ok(lostBy);
        },
      );
      if (deleted.isErr()) return err(deleted.error);
      this.#unsaved.delete(keyOf(scopeId, name));
      this.#revoke(scopeId, [name]);
      try {
        await this.#writeFolder(scopeId, name, undefined);
      } finally {
        await this.#refreshScopes([scopeId]);
      }
      return ok({ lostBy: deleted.value });
    });
  }

  /** Moves a skill to another scope, with its folder. */
  async move(
    ref: SkillRef,
    targetScopeId: string,
    actor: SkillActor,
  ): Promise<Result<SkillDto, SkillError>> {
    const from = await this.deps.scopes.getBySlug(ref.scope);
    if (from.isErr()) return err({ type: "SKILL_NOT_FOUND" });
    const to = await this.deps.scopes.get(targetScopeId);
    if (to.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const fromId = from.value.id;
    const toScopeId = to.value.id;
    const { name } = ref;
    if (fromId === toScopeId) {
      const allowed = await this.deps.database.transaction((tx) =>
        administersSkills(tx, actor),
      );
      return allowed
        ? this.#get(fromId, name)
        : err({ type: "SKILL_FORBIDDEN" });
    }
    const fromKey = keyOf(fromId, name);
    return this.#serialized([fromKey, keyOf(toScopeId, name)], async () => {
      await this.#flushPending(fromKey);
      await this.#flushPending(keyOf(toScopeId, name));
      let files: SkillFiles | undefined;
      try {
        const moved = await this.deps.database.transaction(async (tx) => {
          if (!(await administersSkills(tx, actor))) {
            return { type: "SKILL_FORBIDDEN" } as const;
          }
          const [current] = await tx
            .select({ id: skillTable.id })
            .from(skillTable)
            .where(
              and(eq(skillTable.scopeId, fromId), eq(skillTable.name, name)),
            )
            .for("update");
          if (current === undefined) return undefined;
          const [taken] = await this.#namesIn(tx, toScopeId, name, current.id);
          if (taken !== undefined) {
            return taken.scope === to.value.slug
              ? ({ type: "SKILL_EXISTS" } as const)
              : ({ type: "SKILL_NAME_TAKEN", data: taken } as const);
          }
          await tx
            .delete(skillEnablementTable)
            .where(
              and(
                eq(skillEnablementTable.skillId, current.id),
                eq(skillEnablementTable.scopeId, toScopeId),
              ),
            );
          const [row] = await tx
            .update(skillTable)
            .set({ scopeId: toScopeId, updatedAt: new Date() })
            .where(eq(skillTable.id, current.id))
            .returning({ files: skillTable.files });
          return row;
        });
        if (moved !== undefined && "type" in moved) return err(moved);
        files = moved?.files;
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
      this.#revoke(fromId, [name]);
      try {
        await this.#writeFolder(toScopeId, name, files);
        await this.#writeFolder(fromId, name, undefined);
      } finally {
        await this.#refreshScopes([fromId, toScopeId]);
      }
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

  async #summaries(rows: SummaryRow[]): Promise<SkillSummaryDto[]> {
    const published = rows.filter((row) => row.publishedAt !== null);
    const usedBy = new Map<string, SkillEnablementDto[]>();
    if (published.length > 0) {
      const enablements = await this.deps.database
        .select({
          skillId: skillEnablementTable.skillId,
          scopeId: scopeTable.id,
          scopeSlug: scopeTable.slug,
          scopeName: scopeTable.name,
          scopeColor: scopeTable.color,
          enabledAt: skillEnablementTable.enabledAt,
          agentId: agentTable.id,
          agentName: agentTable.name,
          userId: userTable.id,
          userName: userTable.name,
        })
        .from(skillEnablementTable)
        .innerJoin(scopeTable, eq(scopeTable.id, skillEnablementTable.scopeId))
        .leftJoin(
          agentTable,
          eq(agentTable.id, skillEnablementTable.enabledByAgentId),
        )
        .leftJoin(
          userTable,
          eq(userTable.id, skillEnablementTable.enabledByUserId),
        )
        .where(
          inArray(
            skillEnablementTable.skillId,
            published.map((row) => row.id),
          ),
        )
        .orderBy(asc(scopeTable.name));
      for (const row of enablements) {
        const list = usedBy.get(row.skillId) ?? [];
        list.push({
          scope: {
            id: row.scopeId,
            slug: row.scopeSlug,
            name: row.scopeName,
            color: row.scopeColor,
          },
          enabledAt: row.enabledAt,
          enabledBy: author(row),
        });
        usedBy.set(row.skillId, list);
      }
    }
    return rows.map((row) => toSummary(row, usedBy.get(row.id) ?? []));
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
        publishedAt: skillTable.publishedAt,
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

function toSummary(
  row: SummaryRow,
  usedBy: SkillEnablementDto[],
): SkillSummaryDto {
  const info = describeSkill(row.name, row.skillFile ?? undefined);
  return {
    id: row.id,
    scope: scopeOf(row),
    name: row.name,
    description: info.description,
    problems: info.problems,
    updatedAt: row.updatedAt,
    updatedBy: author(row),
    publishedAt: row.publishedAt,
    usedBy,
  };
}

function author(row: {
  agentId: string | null;
  agentName: string | null;
  userId: string | null;
  userName: string | null;
}): SkillAuthor | null {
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

function administersSkills(
  tx: Transaction,
  actor: SkillActor,
): Promise<boolean> {
  return "agentId" in actor
    ? hasAdministration(tx, {
        kind: "agent",
        id: actor.agentId,
        name: "",
        address: "",
      })
    : Promise.resolve(true);
}

async function mayEnable(
  tx: Transaction,
  actor: SkillActor,
  scopeId: string,
): Promise<boolean> {
  return (
    (await hasScopeAuthority(tx, scopeActorOf(actor), scopeId)) ||
    (await administersSkills(tx, actor))
  );
}

function scopeActorOf(actor: SkillActor): ScopeActor | undefined {
  return "agentId" in actor
    ? { kind: "agent", id: actor.agentId, name: "", address: "" }
    : undefined;
}
