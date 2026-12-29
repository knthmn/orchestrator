import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, posix } from "node:path";

import type { Context } from "@earendil-works/chord/context";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  lt,
  notExists,
  sql,
  sum,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import { AgentId } from "@/definitions/agent.defn";
import {
  AGENT_NEW_FILES_MAX_BYTES,
  AGENT_NEW_FILES_MAX_MIB,
  AGENT_NEW_FILES_WINDOW_MS,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_GUEST_PATH,
  attachmentGuestPath,
  type AttachmentDto,
  AttachmentId,
  type AttachmentOrigin,
  isInlineImage,
  type MessageAttachment,
  UNSENT_ATTACHMENT_TTL_MS,
} from "@/definitions/attachment.defn";
import { senderLabel } from "@/lib/senderLabel";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  attachmentTable,
  deskMessageAttachmentTable,
} from "@/server/database/attachment.schema";
import { userTable } from "@/server/database/auth.schema";
import type { Transaction } from "@/server/database/database";
import { deskMessageTable } from "@/server/database/message.schema";
import { reachMachine, readGuestFile } from "@/server/integrations/toolFiles";
import { AGENT_WORK_PATH } from "@/server/machines/Runner";

type Deps = Pick<Cradle, "database" | "dataDir" | "runner" | "logger">;

export type AttachmentRow = typeof attachmentTable.$inferSelect;

export type AttachmentUploadError = { type: "FILE_TOO_LARGE" };

export type AttachmentLinkError = {
  type: "ATTACHMENT_NOT_FOUND";
  ids: string[];
};

export type AgentFileError = { type: "FILE_REFUSED"; reason: string };

export type StoredFile = AttachmentDto & { sha256: string };

export type AgentFiles = {
  attachments: AttachmentDto[];
  created: StoredFile[];
};

const AGENT_FILE_READ_TIMEOUT_MS = 120_000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const ORPHAN_FOLDER_AGE_MS = 60 * 60 * 1000;
const NAME_MAX_BYTES = 200;
const PARTIAL_PREFIX = ".partial-";

export class AttachmentService {
  readonly hostDir: string;
  readonly viewsDir: string;
  readonly #views = new Map<string, Promise<unknown>>();
  #timer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: Deps) {
    this.hostDir = join(deps.dataDir, "attachments");
    this.viewsDir = join(deps.dataDir, "attachment-views");
  }

  start(): void {
    if (this.#timer !== undefined) return;
    mkdirSync(this.hostDir, { recursive: true });
    this.deps.runner.setSharedMount(ATTACHMENTS_GUEST_PATH, {
      hostPathOf: (owner) => join(this.viewsDir, owner),
      prepare: async (owner) => {
        await this.#queued(owner, () => this.#rebuildView(owner));
      },
    });
    const sweep = () => {
      this.sweep().catch((error: unknown) => {
        this.deps.logger.error(error, "Could not remove unsent attachments");
      });
    };
    this.#timer = setInterval(sweep, SWEEP_INTERVAL_MS);
    this.#timer.unref();
    sweep();
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async upload(
    userId: string,
    file: File,
  ): Promise<Result<AttachmentDto, AttachmentUploadError>> {
    if (file.size > ATTACHMENT_MAX_BYTES)
      return err({ type: "FILE_TOO_LARGE" });
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > ATTACHMENT_MAX_BYTES) {
      return err({ type: "FILE_TOO_LARGE" });
    }
    const stored = await this.#store(bytes, file.name, file.type);
    try {
      const [row] = await this.deps.database
        .insert(attachmentTable)
        .values({ ...stored, uploadedByUserId: userId })
        .returning();
      if (row === undefined) throw new Error("The attachment was not saved");
      return ok(toDto(row));
    } catch (error) {
      await this.#removeFolder(stored.id);
      throw error;
    }
  }

  async #store(
    bytes: Uint8Array,
    fileName: string,
    claimedType: string,
  ): Promise<StoredFile> {
    const id = randomUUID();
    const name = safeFileName(fileName);
    const folder = join(this.hostDir, id);
    try {
      await mkdir(folder, { recursive: true });
      const partial = join(folder, `${PARTIAL_PREFIX}${randomUUID()}`);
      await writeFile(partial, bytes, { mode: 0o644 });
      await rename(partial, join(folder, name));
    } catch (error) {
      await this.#removeFolder(id);
      throw error;
    }
    return {
      id,
      name,
      mimeType: attachmentType(bytes, claimedType),
      size: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }

  async #removeFolder(id: string): Promise<void> {
    await rm(join(this.hostDir, id), { recursive: true, force: true });
  }

  async fromAgent(
    agentId: string,
    paths: readonly string[],
    context?: Context,
  ): Promise<Result<AgentFiles, AgentFileError>> {
    const refused = (reason: string) =>
      err({ type: "FILE_REFUSED" as const, reason });
    const guestPaths = [...new Set(paths.map((path) => posix.normalize(path)))];
    const parent = paths.find((path) => path.split("/").includes(".."));
    if (parent !== undefined) {
      return refused(`${parent} contains "..". Give the direct path.`);
    }
    const forwarded = new Map<string, AttachmentDto>();
    for (const path of guestPaths) {
      if (!path.startsWith(`${ATTACHMENTS_GUEST_PATH}/`)) continue;
      const row = await this.#received(agentId, path);
      if (row === undefined) {
        return refused(`${path} is not a file that was sent to you.`);
      }
      forwarded.set(path, toDto(row));
    }
    const stored = new Map<string, StoredFile>();
    const discard = () => this.discard([...stored.values()]);
    try {
      const own = guestPaths.filter((path) => !forwarded.has(path));
      if (own.length > 0) {
        const env = this.deps.runner.env(agentId, AGENT_WORK_PATH);
        const unreachable = await reachMachine(env, undefined, context);
        if (unreachable !== undefined) return refused(unreachable);
        for (const path of own) {
          const file = await readGuestFile(
            path,
            env,
            {
              folders: [AGENT_WORK_PATH],
              maxBytes: ATTACHMENT_MAX_BYTES,
              timeoutMs: AGENT_FILE_READ_TIMEOUT_MS,
            },
            context,
          );
          if (typeof file === "string") {
            await discard();
            return refused(file);
          }
          stored.set(
            path,
            await this.#store(file.bytes, posix.basename(path), ""),
          );
        }
      }
    } catch (error) {
      await discard();
      throw error;
    }
    return ok({
      attachments: guestPaths.flatMap((path) => {
        const file = forwarded.get(path) ?? stored.get(path);
        return file === undefined
          ? []
          : [
              {
                id: file.id,
                name: file.name,
                mimeType: file.mimeType,
                size: file.size,
              },
            ];
      }),
      created: [...stored.values()],
    });
  }

  async #received(
    agentId: string,
    path: string,
  ): Promise<AttachmentRow | undefined> {
    const id = path.slice(ATTACHMENTS_GUEST_PATH.length + 1).split("/", 1)[0];
    if (!AttachmentId.safeParse(id).success || id === undefined) {
      return undefined;
    }
    const received = await this.receivedIds(agentId, [id]);
    if (!received.has(id)) return undefined;
    const [row] = await this.deps.database
      .select()
      .from(attachmentTable)
      .where(eq(attachmentTable.id, id));
    return row !== undefined && attachmentGuestPath(row) === path
      ? row
      : undefined;
  }

  async recordCreated(
    tx: Transaction,
    agentId: string,
    files: readonly StoredFile[],
  ): Promise<Result<void, AgentFileError>> {
    if (files.length === 0) return ok(undefined);
    const added = files.reduce((total, file) => total + file.size, 0);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`agent-files:${agentId}`}, 0))`,
    );
    const [recent] = await tx
      .select({ bytes: sum(attachmentTable.size) })
      .from(attachmentTable)
      .where(
        and(
          eq(attachmentTable.createdByAgentId, agentId),
          gt(
            attachmentTable.createdAt,
            new Date(Date.now() - AGENT_NEW_FILES_WINDOW_MS),
          ),
        ),
      );
    if (Number(recent?.bytes ?? 0) + added > AGENT_NEW_FILES_MAX_BYTES) {
      return err({
        type: "FILE_REFUSED",
        reason: `You can add at most ${String(AGENT_NEW_FILES_MAX_MIB)} MB of new files in 24 hours. Forwarding a file from ${ATTACHMENTS_GUEST_PATH} does not count.`,
      });
    }
    await tx
      .insert(attachmentTable)
      .values(files.map((file) => ({ ...file, createdByAgentId: agentId })));
    return ok(undefined);
  }

  async discard(files: readonly StoredFile[]): Promise<void> {
    for (const { id } of files) await this.#removeFolder(id);
  }

  async receivedIds(
    agentId: string,
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.deps.database
      .selectDistinct({ id: deskMessageAttachmentTable.attachmentId })
      .from(deskMessageAttachmentTable)
      .innerJoin(
        deskMessageTable,
        eq(deskMessageTable.id, deskMessageAttachmentTable.messageId),
      )
      .where(
        and(
          eq(deskMessageTable.recipientAgentId, agentId),
          inArray(deskMessageAttachmentTable.attachmentId, [...ids]),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  async share(agentId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.#queued(agentId, async () => {
      const files = await this.#receivedFiles(agentId, ids);
      const found = new Set(files.map((file) => file.id));
      const missing = ids.filter((id) => !found.has(id));
      if (missing.length > 0) {
        throw new Error(`Attachments are missing: ${missing.join(", ")}`);
      }
      for (const file of files) await this.#show(agentId, file);
    });
  }

  #queued<T>(owner: string, run: () => Promise<T>): Promise<T> {
    const previous = this.#views.get(owner) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(run);
    this.#views.set(owner, next);
    const forget = () => {
      if (this.#views.get(owner) === next) this.#views.delete(owner);
    };
    next.then(forget, forget);
    return next;
  }

  async #rebuildView(owner: string): Promise<void> {
    const view = join(this.viewsDir, owner);
    await rm(view, { recursive: true, force: true });
    await mkdir(view, { recursive: true });
    if (!AgentId.safeParse(owner).success) return;
    for (const file of await this.#receivedFiles(owner)) {
      try {
        await this.#show(owner, file);
      } catch (error) {
        this.deps.logger.error(
          { err: error, owner, attachmentId: file.id },
          "Could not share an attachment with an agent",
        );
      }
    }
  }

  #receivedFiles(
    agentId: string,
    ids?: readonly string[],
  ): Promise<{ id: string; name: string }[]> {
    return this.deps.database
      .selectDistinct({ id: attachmentTable.id, name: attachmentTable.name })
      .from(attachmentTable)
      .innerJoin(
        deskMessageAttachmentTable,
        eq(deskMessageAttachmentTable.attachmentId, attachmentTable.id),
      )
      .innerJoin(
        deskMessageTable,
        eq(deskMessageTable.id, deskMessageAttachmentTable.messageId),
      )
      .where(
        and(
          eq(deskMessageTable.recipientAgentId, agentId),
          ids === undefined ? undefined : inArray(attachmentTable.id, [...ids]),
        ),
      );
  }

  async #show(
    owner: string,
    { id, name }: { id: string; name: string },
  ): Promise<void> {
    const source = join(this.hostDir, id, name);
    const folder = join(this.viewsDir, owner, id);
    const target = join(folder, name);
    await mkdir(folder, { recursive: true });
    try {
      await link(source, target);
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
      const [stored, shown] = await Promise.all([stat(source), lstat(target)]);
      if (stored.ino === shown.ino && stored.dev === shown.dev) return;
      await rm(target, { recursive: true, force: true });
      await link(source, target);
    }
  }

  /** The user's own uploads, in the given order. */
  async ownUploads(
    userId: string,
    ids: string[],
  ): Promise<Result<AttachmentDto[], AttachmentLinkError>> {
    if (ids.length === 0) return ok([]);
    const rows = await this.deps.database
      .select()
      .from(attachmentTable)
      .where(
        and(
          inArray(attachmentTable.id, ids),
          eq(attachmentTable.uploadedByUserId, userId),
        ),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      return err({ type: "ATTACHMENT_NOT_FOUND", ids: missing });
    }
    return ok(ids.map((id) => toDto(byId.get(id) as AttachmentRow)));
  }

  async link(
    tx: Transaction,
    messageId: number,
    attachments: readonly AttachmentDto[],
  ): Promise<void> {
    if (attachments.length === 0) return;
    await tx
      .insert(deskMessageAttachmentTable)
      .values(
        attachments.map((attachment, position) => ({
          messageId,
          attachmentId: attachment.id,
          position,
        })),
      )
      .onConflictDoNothing();
  }

  async forMessages(
    messageIds: readonly number[],
  ): Promise<Map<number, MessageAttachment[]>> {
    const found = new Map<number, MessageAttachment[]>();
    if (messageIds.length === 0) return found;
    const rows = await this.deps.database
      .select({
        messageId: deskMessageAttachmentTable.messageId,
        attachment: attachmentTable,
        sender: deskMessageTable.sender,
        user: {
          id: userTable.id,
          name: userTable.name,
          email: userTable.email,
        },
        agent: { id: agentTable.id, name: agentTable.name },
      })
      .from(deskMessageAttachmentTable)
      .innerJoin(
        attachmentTable,
        eq(attachmentTable.id, deskMessageAttachmentTable.attachmentId),
      )
      .innerJoin(
        deskMessageTable,
        eq(deskMessageTable.id, deskMessageAttachmentTable.messageId),
      )
      .leftJoin(userTable, eq(userTable.id, attachmentTable.uploadedByUserId))
      .leftJoin(agentTable, eq(agentTable.id, attachmentTable.createdByAgentId))
      .where(inArray(deskMessageAttachmentTable.messageId, [...messageIds]))
      .orderBy(
        asc(deskMessageAttachmentTable.messageId),
        asc(deskMessageAttachmentTable.position),
      );
    for (const row of rows) {
      const list = found.get(row.messageId) ?? [];
      const origin =
        row.sender.type === "agent" ? originOf(row.user, row.agent) : undefined;
      list.push({
        ...toDto(row.attachment),
        ...(origin === undefined ? {} : { origin }),
      });
      found.set(row.messageId, list);
    }
    return found;
  }

  /**
   * An attachment a user may download: one of a sent message, which every
   * signed-in user may read, or the user's own unsent upload.
   */
  async readable(
    userId: string,
    id: string,
  ): Promise<{ row: AttachmentRow; path: string } | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(attachmentTable)
      .where(eq(attachmentTable.id, id));
    if (row === undefined) return undefined;
    if (row.uploadedByUserId !== userId) {
      const [linked] = await this.deps.database
        .select({ id: deskMessageAttachmentTable.attachmentId })
        .from(deskMessageAttachmentTable)
        .where(eq(deskMessageAttachmentTable.attachmentId, id))
        .limit(1);
      if (linked === undefined) return undefined;
    }
    return { row, path: join(this.hostDir, row.id, row.name) };
  }

  /** Remove uploads that no message uses after a day, and folders without a record. */
  async sweep(now = new Date()): Promise<string[]> {
    const removed = await this.deps.database
      .delete(attachmentTable)
      .where(
        and(
          lt(
            attachmentTable.createdAt,
            new Date(now.getTime() - UNSENT_ATTACHMENT_TTL_MS),
          ),
          this.#withoutMessage(),
        ),
      )
      .returning({ id: attachmentTable.id });
    const ids = removed.map((row) => row.id);
    for (const id of ids) {
      await rm(join(this.hostDir, id), { recursive: true, force: true });
    }
    const orphans = await this.#orphanFolders(now);
    for (const name of orphans) {
      await rm(join(this.hostDir, name), { recursive: true, force: true });
    }
    return [...ids, ...orphans];
  }

  #withoutMessage() {
    return notExists(
      this.deps.database
        .select({ one: sql`1` })
        .from(deskMessageAttachmentTable)
        .where(eq(deskMessageAttachmentTable.attachmentId, attachmentTable.id)),
    );
  }

  async #orphanFolders(now: Date): Promise<string[]> {
    let entries: string[];
    try {
      entries = await readdir(this.hostDir);
    } catch {
      return [];
    }
    if (entries.length === 0) return [];
    const known = new Set(
      (
        await this.deps.database
          .select({ id: attachmentTable.id })
          .from(attachmentTable)
      ).map((row) => row.id),
    );
    const orphans: string[] = [];
    for (const name of entries) {
      if (known.has(name)) continue;
      const info = await stat(join(this.hostDir, name)).catch(() => undefined);
      if (
        info !== undefined &&
        now.getTime() - info.mtimeMs > ORPHAN_FOLDER_AGE_MS
      ) {
        orphans.push(name);
      }
    }
    return orphans;
  }
}

function originOf(
  user: { id: string; name: string; email: string } | null,
  agent: { id: string; name: string } | null,
): AttachmentOrigin | undefined {
  if (user !== null) {
    return { type: "user", userId: user.id, name: senderLabel(user) };
  }
  if (agent !== null) {
    return { type: "agent", agentId: agent.id, name: agent.name };
  }
  return undefined;
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function toDto(row: AttachmentRow): AttachmentDto {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mimeType,
    size: row.size,
  };
}

/** A file name that is safe as one path segment and on one line. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[/\\]/g, "_")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/[[\]]/g, "_")
    .trim()
    .replace(/^\.+/, "");
  const fallback = cleaned === "" ? "file" : cleaned;
  return truncateBytes(fallback, NAME_MAX_BYTES);
}

function truncateBytes(name: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(name).byteLength <= maxBytes) return name;
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
  const budget = maxBytes - encoder.encode(extension).byteLength;
  let stem = "";
  for (const char of name.slice(0, name.length - extension.length)) {
    if (encoder.encode(stem + char).byteLength > budget) break;
    stem += char;
  }
  return stem + extension;
}

/**
 * The type to store: an image type only when the bytes are that image, so the
 * chat never shows other content inline.
 */
export function attachmentType(bytes: Uint8Array, claimed: string): string {
  const sniffed = sniffImageType(bytes);
  if (sniffed !== undefined) return sniffed;
  const type = claimed.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(type)) {
    return "application/octet-stream";
  }
  return isInlineImage(type) ? "application/octet-stream" : type;
}

export function sniffImageType(bytes: Uint8Array): string | undefined {
  const starts = (signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (
    starts([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    starts([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return "image/gif";
  }
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  return undefined;
}
