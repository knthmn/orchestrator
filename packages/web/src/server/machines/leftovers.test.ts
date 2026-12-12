import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  claimDataDir,
  readQcow2BackingFile,
  releaseDataDir,
  removeOrphanedFiles,
  stopOrphanedVms,
  waitForStoppedVms,
} from "@/server/machines/leftovers";

function qcow2(backing: string | undefined): Buffer {
  const header = Buffer.alloc(72);
  header.writeUInt32BE(0x514649fb, 0);
  header.writeUInt32BE(3, 4);
  if (backing === undefined) {
    return header;
  }
  const name = Buffer.from(backing, "utf8");
  header.writeBigUInt64BE(BigInt(header.length), 8);
  header.writeUInt32BE(name.length, 16);
  return Buffer.concat([header, name]);
}

describe("leftovers", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "machine-leftovers-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("fails closed while a signaled writer is still alive", async () => {
    await expect(waitForStoppedVms([process.pid], 0)).rejects.toThrow(
      "VM writers did not exit",
    );
    await expect(waitForStoppedVms([])).resolves.toBeUndefined();
  });

  it("reads the backing file of a qcow2 overlay", async () => {
    await writeFile(
      join(dir, "a.qcow2"),
      qcow2("/data/local/sandbox/root.qcow2"),
    );
    await writeFile(join(dir, "b.qcow2"), qcow2(undefined));
    await writeFile(join(dir, "c.qcow2"), "not a disk");

    expect(readQcow2BackingFile(join(dir, "a.qcow2"))).toBe(
      "/data/local/sandbox/root.qcow2",
    );
    expect(readQcow2BackingFile(join(dir, "b.qcow2"))).toBeUndefined();
    expect(readQcow2BackingFile(join(dir, "c.qcow2"))).toBeUndefined();
  });

  it("removes this data directory's temp files and overlays", async () => {
    const machinesRoot = "/data/local/sandbox";
    const own = join(dir, "own");
    const shared = join(dir, "shared");
    await mkdir(join(own, "gondolin-ssh-1234"), { recursive: true });
    await writeFile(join(own, "gondolin-ssh-1234", "id_ed25519"), "key");
    await writeFile(join(own, "gondolin-disk-0000aaaa.qcow2"), "disk");
    await writeFile(join(own, "spill.txt"), "keep");
    await mkdir(shared);
    await writeFile(
      join(shared, "gondolin-disk-0000aaaa.qcow2"),
      qcow2(`${machinesRoot}/root.qcow2`),
    );
    await writeFile(
      join(shared, "gondolin-disk-0000bbbb.qcow2"),
      qcow2(`${machinesRoot}/images/x/rootfs.ext4`),
    );
    await writeFile(
      join(shared, "gondolin-disk-0000cccc.qcow2"),
      qcow2("/other/data/local/sandbox/root.qcow2"),
    );
    await writeFile(
      join(shared, "gondolin-disk-0000dddd.qcow2"),
      qcow2("/backup/data/local/sandbox/root.qcow2"),
    );
    await writeFile(
      join(shared, "unrelated.qcow2"),
      qcow2(`${machinesRoot}/root.qcow2`),
    );

    const removed = removeOrphanedFiles(machinesRoot, own, shared);

    expect(removed.sort()).toEqual([
      join(own, "gondolin-disk-0000aaaa.qcow2"),
      join(own, "gondolin-ssh-1234"),
      join(shared, "gondolin-disk-0000aaaa.qcow2"),
      join(shared, "gondolin-disk-0000bbbb.qcow2"),
    ]);
    expect(existsSync(join(own, "spill.txt"))).toBe(true);
    expect(existsSync(join(shared, "gondolin-disk-0000cccc.qcow2"))).toBe(true);
    expect(existsSync(join(shared, "gondolin-disk-0000dddd.qcow2"))).toBe(true);
    expect(existsSync(join(shared, "unrelated.qcow2"))).toBe(true);
  });

  it("stops only QEMU processes that use this data directory's images", () => {
    const killed: number[] = [];
    const images = "/Users/me/Application Support/data/local/sandbox/images";

    const stopped = stopOrphanedVms(
      images,
      [
        {
          pid: 11,
          command: `/opt/homebrew/bin/qemu-system-aarch64 -kernel ${images}/x/vmlinuz-virt`,
        },
        {
          pid: 12,
          command: `qemu-system-x86_64 -drive file=${images}/x/rootfs.ext4,if=virtio`,
        },
        {
          pid: 13,
          command: `qemu-system-x86_64 -kernel /backup${images}/x/vmlinuz-virt`,
        },
        { pid: 14, command: `vim ${images}/x/manifest.json` },
        { pid: process.pid, command: `qemu-system-x86_64 ${images}/x/k` },
      ],
      (pid) => killed.push(pid),
    );

    expect(stopped).toEqual([11, 12]);
    expect(killed).toEqual([11, 12]);
  });

  it("never signals a command-matching process in experimental conservative mode", () => {
    const killed: number[] = [];
    expect(() =>
      stopOrphanedVms(
        "/owned/images",
        [
          {
            pid: 12345,
            command: "qemu-system-x86_64 -kernel /owned/images/a/kernel",
          },
        ],
        (pid) => killed.push(pid),
        true,
      ),
    ).toThrow("without signaling");
    expect(killed).toEqual([]);
    expect(
      stopOrphanedVms("/owned/images", [], (pid) => killed.push(pid), true),
    ).toEqual([]);
  });

  it("does not adopt a reused PID or remove any existing experimental lock", async () => {
    const lock = join(dir, "experimental.pid");
    expect(claimDataDir(lock, 100, () => false, true)).toBeUndefined();
    expect(claimDataDir(lock, 100, () => false, true)).toBe(100);
    expect(await readFile(lock, "utf8")).toBe("100\n");
    await writeFile(lock, "200\n");
    expect(claimDataDir(lock, 100, () => false, true)).toBe(200);
    expect(await readFile(lock, "utf8")).toBe("200\n");
    await writeFile(lock, "malformed");
    expect(claimDataDir(lock, 100, () => false, true)).toBe(-1);
    expect(await readFile(lock, "utf8")).toBe("malformed");
  });

  it("claims the data folder unless another live process holds it", async () => {
    const lock = join(dir, "server.pid");
    const alive = (pid: number) => pid === 200;

    expect(claimDataDir(lock, 100, alive)).toBeUndefined();
    expect(claimDataDir(lock, 100, alive)).toBeUndefined();
    await writeFile(lock, "200\n");
    expect(claimDataDir(lock, 100, alive)).toBe(200);
    await writeFile(lock, "300\n");
    expect(claimDataDir(lock, 100, alive)).toBeUndefined();
    expect(await readFile(lock, "utf8")).toBe("100\n");

    releaseDataDir(lock, 999);
    expect(existsSync(lock)).toBe(true);
    releaseDataDir(lock, 100);
    expect(existsSync(lock)).toBe(false);
  });
});
