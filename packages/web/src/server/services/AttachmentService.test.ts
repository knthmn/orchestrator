import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  BACKGROUND_CONTEXT,
  withAbortSignal,
} from "@earendil-works/chord/context";
import { ReadonlyProvider, RealFSProvider } from "@earendil-works/gondolin";
import { isNotNull, ne } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  AGENT_NEW_FILES_MAX_BYTES,
  ATTACHMENT_MAX_BYTES,
  attachmentGuestPath,
} from "@/definitions/attachment.defn";
import { agentTable } from "@/server/database/agent.schema";
import { attachmentTable } from "@/server/database/attachment.schema";
import { userTable } from "@/server/database/auth.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import { isOwnerMount } from "@/server/machines/Runner";
import { testGuestEnv } from "@/server/machines/testGuestEnv";
import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import {
  attachmentType,
  safeFileName,
  type StoredFile,
} from "@/server/services/AttachmentService";
import { newAgentProcess } from "@/server/testAgents";
import { seededAgent, useTestDependencies } from "@/server/testUtils";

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
    vi.restoreAllMocks();
    const { database } = getContainer().cradle;
    await database.delete(attachmentTable).where(isNotNull(attachmentTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
  });

  afterAll(async () => {
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  async function sentMessage(ids: string[]): Promise<number> {
    const { database } = getContainer().cradle;
    const lead = await seededAgent(getContainer().cradle);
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

  async function newAgent(name: string) {
    return (
      await getContainer().cradle.agents.create({
        name,
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
  }

  async function deliver(
    recipientAgentId: string,
    files: { id: string; name: string; mimeType: string; size: number }[],
    senderAgent?: { id: string; name: string },
    created: StoredFile[] = [],
  ): Promise<number> {
    const { database } = getContainer().cradle;
    return database.transaction(async (tx) => {
      const [row] = await tx
        .insert(deskMessageTable)
        .values({
          recipientAgentId,
          senderAgentId: senderAgent?.id ?? null,
          sender:
            senderAgent === undefined
              ? { type: "user", userId: "user-1", name: "Ann" }
              : {
                  type: "agent",
                  agentId: senderAgent.id,
                  name: senderAgent.name,
                },
          text: "hi",
          quoteIds: [],
          requestId: crypto.randomUUID(),
        })
        .returning();
      if (row === undefined) throw new Error("No message");
      if (senderAgent !== undefined) {
        (
          await attachments().recordCreated(tx, senderAgent.id, created)
        )._unsafeUnwrap();
      }
      await attachments().link(tx, row.id, files);
      return row.id;
    });
  }

  function guestMachine() {
    const { runner, dataDir } = getContainer().cradle;
    const root = join(dataDir, `guest-${crypto.randomUUID()}`);
    const work = join(root, "work");
    mkdirSync(work, { recursive: true });
    vi.spyOn(runner, "env").mockReturnValue(testGuestEnv(root));
    return { root, work };
  }

  function mountOf(service = attachments()) {
    service.start();
    service.stop();
    const runner = getContainer().cradle.runner as TestLocalRunner;
    const mount = runner.sharedMounts.get("/attachments");
    if (mount === undefined || !isOwnerMount(mount)) {
      throw new Error("The attachments are not mounted per agent");
    }
    return mount;
  }

  const storedFolders = () => readdirSync(attachments().hostDir).sort();

  it("mounts only the files each agent received, also after a restart", async () => {
    const [alice, bob] = [await newAgent("Alice"), await newAgent("Bob")];
    const file = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    await deliver(alice.id, [file]);

    const restarted = newAgentProcess(getContainer().cradle);
    for (const service of [attachments(), restarted.cradle.attachments]) {
      const mount = mountOf(service);
      await mount.prepare(alice.id);
      await mount.prepare(bob.id);
      expect(readdirSync(mount.hostPathOf(alice.id))).toEqual([file.id]);
      expect(
        readFileSync(join(mount.hostPathOf(alice.id), file.id, file.name)),
      ).toEqual(Buffer.from("a"));
      expect(readdirSync(mount.hostPathOf(bob.id))).toEqual([]);
      expect(
        existsSync(join(mount.hostPathOf(bob.id), file.id, file.name)),
      ).toBe(false);
    }
    await restarted.close();
  });

  it("shows a running machine only its own files, including new ones", async () => {
    const [alice, bob] = [await newAgent("Alice"), await newAgent("Bob")];
    const mount = mountOf();
    await mount.prepare(alice.id);
    await mount.prepare(bob.id);
    const machine = (agentId: string) =>
      new ReadonlyProvider(new RealFSProvider(mount.hostPathOf(agentId)));
    const [alices, bobs] = [machine(alice.id), machine(bob.id)];
    const file = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    await deliver(alice.id, [file]);
    await attachments().share(alice.id, [file.id]);

    const path = `/${file.id}/${file.name}`;
    const handle = await alices.open(path, "r");
    expect(await handle.readFile({ encoding: "utf8" })).toBe("a");
    await handle.close();
    await expect(alices.open(path, "w")).rejects.toThrow();
    await expect(alices.unlink(path)).rejects.toThrow();
    expect(await bobs.readdir("/")).toEqual([]);
    await expect(bobs.open(path, "r")).rejects.toThrow("ENOENT");
    await expect(bobs.open(`/../${alice.id}${path}`, "r")).rejects.toThrow();
  });

  it("stops reading files when the call is cancelled", async () => {
    const alice = await newAgent("Alice");
    const { work } = guestMachine();
    writeFileSync(join(work, "a.txt"), "a");
    const before = storedFolders();
    const cancelled = withAbortSignal(AbortSignal.abort(), BACKGROUND_CONTEXT);
    await expect(
      attachments().fromAgent(alice.id, ["/work/a.txt"], cancelled),
    ).rejects.toThrow();
    expect(storedFolders()).toEqual(before);
  });

  it("replaces wrong entries under a received ID", async () => {
    const bob = await newAgent("Bob");
    const mount = mountOf();
    const file = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    await deliver(bob.id, [file]);
    const folder = join(mount.hostPathOf(bob.id), file.id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "extra.txt"), "extra");
    writeFileSync(join(folder, file.name), "wrong");

    await attachments().share(bob.id, [file.id]);
    expect(readFileSync(join(folder, file.name), "utf8")).toBe("a");
    await mount.prepare(bob.id);
    expect(readdirSync(folder)).toEqual([file.name]);
  });

  it("adds a new file to a mounted folder", async () => {
    const bob = await newAgent("Bob");
    const mount = mountOf();
    await mount.prepare(bob.id);
    const folder = mount.hostPathOf(bob.id);
    const file = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    await deliver(bob.id, [file]);

    await attachments().share(bob.id, [file.id]);

    expect(readdirSync(folder)).toEqual([file.id]);
    await expect(
      attachments().share(bob.id, [crypto.randomUUID()]),
    ).rejects.toThrow("Attachments are missing");
  });

  it("copies a file from /work, so later changes do not reach it", async () => {
    const [alice, bob] = [await newAgent("Alice"), await newAgent("Bob")];
    const { work } = guestMachine();
    writeFileSync(join(work, "report.txt"), "original");
    const sent = (
      await attachments().fromAgent(alice.id, [
        "/work/report.txt",
        "/work/./report.txt",
      ])
    )._unsafeUnwrap();
    expect(sent.attachments).toHaveLength(1);
    await deliver(bob.id, sent.attachments, alice, sent.created);
    await attachments().share(
      bob.id,
      sent.attachments.map((file) => file.id),
    );

    writeFileSync(join(work, "report.txt"), "changed");
    rmSync(join(work, "report.txt"));

    const [file] = sent.attachments;
    expect(
      readFileSync(
        join(attachments().viewsDir, bob.id, file?.id ?? "", "report.txt"),
        "utf8",
      ),
    ).toBe("original");
  });

  it("keeps the origin of a file that is forwarded twice", async () => {
    const [alice, bob, carol] = [
      await newAgent("Alice"),
      await newAgent("Bob"),
      await newAgent("Carol"),
    ];
    const { work } = guestMachine();
    writeFileSync(join(work, "own.txt"), "own");
    const upload = (
      await attachments().upload("user-1", new File(["a"], "a.txt"))
    )._unsafeUnwrap();
    await deliver(alice.id, [upload]);
    const first = (
      await attachments().fromAgent(alice.id, [
        attachmentGuestPath(upload),
        "/work/own.txt",
      ])
    )._unsafeUnwrap();
    await deliver(bob.id, first.attachments, alice, first.created);
    const before = storedFolders();
    const second = (
      await attachments().fromAgent(
        bob.id,
        first.attachments.map(attachmentGuestPath),
      )
    )._unsafeUnwrap();
    expect(second).toEqual({ attachments: first.attachments, created: [] });
    expect(storedFolders()).toEqual(before);
    const messageId = await deliver(carol.id, second.attachments, bob);

    const found = await attachments().forMessages([messageId]);
    expect(found.get(messageId)?.map((item) => item.origin)).toEqual([
      { type: "user", userId: "user-1", name: "user-1 (user-1@example.com)" },
      { type: "agent", agentId: alice.id, name: "Alice" },
    ]);
  });

  it("refuses files the agent may not send and keeps nothing", async () => {
    const [alice, bob] = [await newAgent("Alice"), await newAgent("Bob")];
    const { root, work } = guestMachine();
    writeFileSync(join(work, "ok.txt"), "ok");
    writeFileSync(
      join(work, "big.bin"),
      new Uint8Array(ATTACHMENT_MAX_BYTES + 1),
    );
    mkdirSync(join(work, "folder"));
    writeFileSync(join(root, "secret.txt"), "secret");
    symlinkSync(join(root, "secret.txt"), join(work, "link.txt"));
    const unrelated = (
      await attachments().upload("user-1", new File(["p"], "p.txt"))
    )._unsafeUnwrap();
    await deliver(bob.id, [unrelated]);
    const before = storedFolders();

    for (const [path, reason] of [
      ["/work/big.bin", "larger than 25 MB"],
      ["/work/folder", "not a file"],
      ["/work/link.txt", "not under /work"],
      ["/work/../secret.txt", 'contains ".."'],
      ["/work/missing/../ok.txt", 'contains ".."'],
      ["/work/ok.txt ", "ok.txt"],
      ["/work/missing.txt", "missing.txt"],
      [attachmentGuestPath(unrelated), "not a file that was sent to you"],
      [`/attachments/${unrelated.id}`, "not a file that was sent to you"],
      ["/attachments/nope/x", "not a file that was sent to you"],
    ] as const) {
      const refused = (
        await attachments().fromAgent(alice.id, ["/work/ok.txt", path])
      )._unsafeUnwrapErr();
      expect(refused.type).toBe("FILE_REFUSED");
      expect(refused.reason).toContain(reason);
    }
    expect(storedFolders()).toEqual(before);
  });

  it("limits the new files of an agent in 24 hours, but not forwards", async () => {
    const [alice, bob] = [await newAgent("Alice"), await newAgent("Bob")];
    const { work } = guestMachine();
    writeFileSync(join(work, "a.txt"), "ab");
    const { database } = getContainer().cradle;
    const used = async (createdAt: Date) =>
      database.insert(attachmentTable).values({
        id: crypto.randomUUID(),
        createdByAgentId: alice.id,
        name: "used.bin",
        mimeType: "application/octet-stream",
        size: AGENT_NEW_FILES_MAX_BYTES - 1,
        sha256: "",
        createdAt,
      });
    await used(new Date(Date.now() - 25 * 60 * 60 * 1000));
    const first = (
      await attachments().fromAgent(alice.id, ["/work/a.txt"])
    )._unsafeUnwrap();
    await deliver(bob.id, first.attachments, alice, first.created);
    await deliver(alice.id, first.attachments, bob);
    await used(new Date());
    const messages = await database.$count(deskMessageTable);
    const before = storedFolders();

    expect(
      (
        await getContainer().cradle.desks.send(bob.id, {
          content: "over the limit",
          requestId: "over-the-limit",
          from: { type: "agent", agentId: alice.id, name: alice.name },
          files: ["/work/a.txt"],
        })
      )._unsafeUnwrapErr(),
    ).toMatchObject({
      type: "FILE_REFUSED",
      reason: expect.stringContaining("at most 500 MB") as string,
    });
    expect(await database.$count(deskMessageTable)).toBe(messages);
    expect(storedFolders()).toEqual(before);
    const stored = await database.$count(attachmentTable);
    const forwarded = await getContainer().cradle.desks.send(bob.id, {
      content: "forwarded",
      requestId: "forwarded",
      from: { type: "agent", agentId: alice.id, name: alice.name },
      files: first.attachments.map(attachmentGuestPath),
    });
    expect(forwarded._unsafeUnwrap().attachments).toMatchObject(
      first.attachments,
    );
    expect(await database.$count(attachmentTable)).toBe(stored);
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
