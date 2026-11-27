import { existsSync, mkdirSync, readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { isNotNull, ne } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import { ATTACHMENT_MAX_BYTES } from "@/definitions/attachment.defn";
import { agentTable } from "@/server/database/agent.schema";
import { attachmentTable } from "@/server/database/attachment.schema";
import { userTable } from "@/server/database/auth.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import {
  attachmentType,
  safeFileName,
} from "@/server/services/AttachmentService";
import { rootDefaultAgent, useTestDependencies } from "@/server/testUtils";

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

describe("AttachmentService", () => {
  const { getContainer } = useTestDependencies();
  const attachments = () => getContainer().cradle.attachments;

  beforeAll(async () => {
    const { database } = getContainer().cradle;
    for (const id of ["user-1", "user-2"]) {
      await database.insert(userTable).values({
        id,
        name: id,
        email: `${id}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
  });

  afterEach(async () => {
    const { database } = getContainer().cradle;
    await database.delete(attachmentTable).where(isNotNull(attachmentTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
  });

  async function sentMessage(ids: string[]): Promise<number> {
    const { database } = getContainer().cradle;
    const lead = await rootDefaultAgent(getContainer().cradle);
    const [row] = await database
      .insert(deskMessageTable)
      .values({
        recipientAgentId: lead.id,
        sender: { type: "user", userId: "user-1", name: "Ann" },
        text: "hi",
        quoteIds: [],
        requestId: crypto.randomUUID(),
      })
      .returning();
    const messageId = row?.id ?? 0;
    const owned = (
      await attachments().ownUploads("user-1", ids)
    )._unsafeUnwrap();
    await database.transaction((tx) =>
      attachments().link(tx, messageId, owned),
    );
    return messageId;
  }

  it("mounts the store read-only in every machine", () => {
    attachments().start();
    attachments().stop();
    const runner = getContainer().cradle.runner as TestLocalRunner;
    expect(runner.sharedMounts.get("/attachments")).toEqual({
      hostPath: attachments().hostDir,
      readOnly: true,
    });
  });

  it("stores an upload in its own folder", async () => {
    const uploaded = (
      await attachments().upload(
        "user-1",
        new File([PNG], "../shot.png", { type: "image/png" }),
      )
    )._unsafeUnwrap();
    expect(uploaded).toMatchObject({
      name: "_shot.png",
      mimeType: "image/png",
      size: PNG.byteLength,
    });
    const path = join(attachments().hostDir, uploaded.id, uploaded.name);
    expect(readFileSync(path)).toEqual(Buffer.from(PNG));
  });

  it("refuses a file over the limit", async () => {
    const big = new File([new Uint8Array(ATTACHMENT_MAX_BYTES + 1)], "big");
    expect(
      (await attachments().upload("user-1", big))._unsafeUnwrapErr(),
    ).toEqual({ type: "FILE_TOO_LARGE" });
  });

  it("links only the user's own uploads, in order", async () => {
    const first = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    const second = (
      await attachments().upload("user-1", new File(["b"], "b.txt"))
    )._unsafeUnwrap();
    const other = (
      await attachments().upload("user-2", new File(["c"], "c.txt"))
    )._unsafeUnwrap();

    expect(
      (
        await attachments().ownUploads("user-1", [first.id, other.id])
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "ATTACHMENT_NOT_FOUND", ids: [other.id] });

    const messageId = await sentMessage([second.id, first.id]);
    const found = await attachments().forMessages([messageId]);
    expect(found.get(messageId)?.map((item) => item.name)).toEqual([
      "b.txt",
      "a.txt",
    ]);
  });

  it("lets other users read only sent uploads", async () => {
    const unsent = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    const sent = (
      await attachments().upload("user-1", new File(["b"], "b.txt"))
    )._unsafeUnwrap();
    await sentMessage([sent.id]);

    expect(await attachments().readable("user-1", unsent.id)).toBeDefined();
    expect(await attachments().readable("user-2", unsent.id)).toBeUndefined();
    expect(await attachments().readable("user-2", sent.id)).toMatchObject({
      row: { id: sent.id },
    });
  });

  it("removes old unsent uploads and folders without a record", async () => {
    const old = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    const sent = (
      await attachments().upload("user-1", new File(["b"], "b.txt"))
    )._unsafeUnwrap();
    await sentMessage([sent.id]);
    const fresh = (
      await attachments().upload("user-1", new File(["c"], "c.txt"))
    )._unsafeUnwrap();
    const orphan = join(attachments().hostDir, "orphan");
    mkdirSync(orphan);
    const hourAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(orphan, hourAgo, hourAgo);
    const { database } = getContainer().cradle;
    const dayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await database
      .update(attachmentTable)
      .set({ createdAt: dayAgo })
      .where(ne(attachmentTable.id, fresh.id));

    const removed = await attachments().sweep();

    expect(removed.sort()).toEqual([old.id, "orphan"].sort());
    expect(existsSync(join(attachments().hostDir, old.id))).toBe(false);
    expect(existsSync(join(attachments().hostDir, sent.id))).toBe(true);
    expect(existsSync(join(attachments().hostDir, fresh.id))).toBe(true);
    expect(existsSync(orphan)).toBe(false);
  });
});

describe("safeFileName", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["a/b\\c.txt", "a_b_c.txt"],
    ["..hidden", "hidden"],
    ["line\nbreak.txt", "linebreak.txt"],
    ["[message m1].txt", "_message m1_.txt"],
    ["", "file"],
    ["...", "file"],
  ])("cleans %j", (name, expected) => {
    expect(safeFileName(name)).toBe(expected);
  });

  it("keeps the extension of a long name", () => {
    const name = safeFileName(`${"é".repeat(300)}.png`);
    expect(new TextEncoder().encode(name).byteLength).toBeLessThanOrEqual(200);
    expect(name.endsWith(".png")).toBe(true);
  });
});

describe("attachmentType", () => {
  it("trusts image types only when the bytes match", () => {
    expect(attachmentType(PNG, "text/plain")).toBe("image/png");
    expect(attachmentType(new Uint8Array([1, 2]), "image/png")).toBe(
      "application/octet-stream",
    );
    expect(
      attachmentType(new Uint8Array([1]), "text/plain; charset=utf-8"),
    ).toBe("text/plain");
    expect(attachmentType(new Uint8Array([1]), "")).toBe(
      "application/octet-stream",
    );
    expect(attachmentType(new Uint8Array([1]), "bad type")).toBe(
      "application/octet-stream",
    );
  });
});
