import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { and, asc, eq, inArray, lt, notExists, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_GUEST_PATH,
  type AttachmentDto,
  isInlineImage,
  UNSENT_ATTACHMENT_TTL_MS,
} from "@/definitions/attachment.defn";
import type { Cradle } from "@/server/cradle";
import {
  attachmentTable,
  deskMessageAttachmentTable,
} from "@/server/database/attachment.schema";
import type { Transaction } from "@/server/database/database";

type Deps = Pick<Cradle, "database" | "dataDir" | "runner" | "logger">;

export type AttachmentRow = typeof attachmentTable.$inferSelect;

export type AttachmentUploadError = { type: "FILE_TOO_LARGE" };

export type AttachmentLinkError = {
  type: "ATTACHMENT_NOT_FOUND";
  ids: string[];
};

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const ORPHAN_FOLDER_AGE_MS = 60 * 60 * 1000;
const NAME_MAX_BYTES = 200;
const PARTIAL_PREFIX = ".partial-";

/**
 * Files that users attach to desk messages. They live outside the agents'
 * machines, in `$DATA_DIR/attachments/<id>/<name>`, and every machine mounts
 * that folder read-only.
 */
export class AttachmentService {
  readonly hostDir: string;
  #timer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: Deps) {
    this.hostDir = join(deps.dataDir, "attachments");
  }

  start(): void {
    if (this.#timer !== undefined) return;
    mkdirSync(this.hostDir, { recursive: true });
    this.deps.runner.setSharedMount(ATTACHMENTS_GUEST_PATH, {
      hostPath: this.hostDir,
      readOnly: true,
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
    const id = randomUUID();
    const name = safeFileName(file.name);
    const mimeType = attachmentType(bytes, file.type);
    const folder = join(this.hostDir, id);
    try {
      await mkdir(folder, { recursive: true });
      const partial = join(folder, `${PARTIAL_PREFIX}${randomUUID()}`);
      await writeFile(partial, bytes, { mode: 0o644 });
      await rename(partial, join(folder, name));
      const [row] = await this.deps.database
        .insert(attachmentTable)
        .values({
          id,
          uploadedByUserId: userId,
          name,
          mimeType,
          size: bytes.byteLength,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        })
        .returning();
      if (row === undefined) throw new Error("The attachment was not saved");
      return ok(toDto(row));
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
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
  ): Promise<Map<number, AttachmentDto[]>> {
    const found = new Map<number, AttachmentDto[]>();
    if (messageIds.length === 0) return found;
    const rows = await this.deps.database
      .select({
        messageId: deskMessageAttachmentTable.messageId,
        attachment: attachmentTable,
      })
      .from(deskMessageAttachmentTable)
      .innerJoin(
        attachmentTable,
        eq(attachmentTable.id, deskMessageAttachmentTable.attachmentId),
      )
      .where(inArray(deskMessageAttachmentTable.messageId, [...messageIds]))
      .orderBy(
        asc(deskMessageAttachmentTable.messageId),
        asc(deskMessageAttachmentTable.position),
      );
    for (const row of rows) {
      const list = found.get(row.messageId) ?? [];
      list.push(toDto(row.attachment));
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
          notExists(
            this.deps.database
              .select({ one: sql`1` })
              .from(deskMessageAttachmentTable)
              .where(
                eq(deskMessageAttachmentTable.attachmentId, attachmentTable.id),
              ),
          ),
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
