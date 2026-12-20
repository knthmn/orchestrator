import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { copyFile, lstat, open } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import type { Logger } from "pino";
import * as z from "zod";

import type { MachineBootSource } from "./driver.ts";
import { listProcesses, readQcow2BackingFile } from "./leftovers.ts";
import { assertValidOwner, type MachinePaths, ownerPaths } from "./paths.ts";

const receiptSchema = z
  .object({
    version: z.literal(2),
    generation: z.uuid(),
    owner: z.string(),
    buildId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
    imageDir: z.string(),
    serverPid: z.number().int().positive(),
    qemuPid: z.number().int().positive().nullable(),
    dev: z.string(),
    ino: z.string(),
    checkpointHash: z.string().nullable(),
    manifestHash: z.string(),
    rootfsHash: z.string(),
    publication: z
      .object({
        source: z.enum(["next", "temporary"]),
        dev: z.string(),
        ino: z.string(),
        hash: z.string(),
      })
      .strict()
      .optional(),
  })
  .strict();

type Receipt = z.infer<typeof receiptSchema>;
const execFileAsync = promisify(execFile);
const pendingHashes = new Map<string, Promise<string>>();
const preparingRoots = new Set<string>();
let hashQueue: Promise<unknown> = Promise.resolve();

export function assertExperimentalRootRecoveryAvailable(): string {
  assert.equal(
    process.platform,
    "linux",
    "Experimental root recovery requires a fenced replacement Linux container",
  );
  return z.uuid().parse(process.env["MACHINE_ROOT_RECOVERY_FENCED_GENERATION"]);
}

export function recoveryPaths(paths: MachinePaths, owner: string) {
  const root = ownerPaths(paths, owner).rootDisk;
  return {
    active: join(dirname(root), "root.active.qcow2"),
    receipt: join(dirname(root), "root.recovery.json"),
    next: join(dirname(root), "root.next.qcow2"),
    temporary: join(dirname(root), "root.next.qcow2.recovering.qcow2"),
  };
}

export function syncFile(path: string): void {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function regular(path: string): void {
  assert(lstatSync(path).isFile(), `Not a regular file: ${path}`);
  assert.equal(realpathSync(path), resolve(path), `Symlink in path: ${path}`);
}

export function hashRecoveryFile(path: string): Promise<string> {
  const key = resolve(path);
  const pending = pendingHashes.get(key);
  if (pending !== undefined) return pending;
  const result = hashQueue.then(async () => {
    regular(key);
    const file = await open(key, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const before = await file.stat({ bigint: true });
      assert(before.isFile());
      const digest = createHash("sha256");
      const buffer = Buffer.alloc(1024 * 1024);
      for (;;) {
        const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) break;
        digest.update(buffer.subarray(0, bytesRead));
      }
      const after = await file.stat({ bigint: true });
      const current = await lstat(key, { bigint: true });
      for (const field of [
        "dev",
        "ino",
        "size",
        "mtimeNs",
        "ctimeNs",
      ] as const) {
        assert.equal(
          after[field],
          before[field],
          `File changed while hashing: ${key}`,
        );
        assert.equal(
          current[field],
          before[field],
          `File replaced while hashing: ${key}`,
        );
      }
      regular(key);
      return digest.digest("hex");
    } finally {
      await file.close();
    }
  });
  pendingHashes.set(key, result);
  hashQueue = result.catch(() => undefined);
  const clear = () => {
    if (pendingHashes.get(key) === result) pendingHashes.delete(key);
  };
  void result.then(clear, clear);
  return result;
}

async function qemu(...args: string[]): Promise<void> {
  await execFileAsync("qemu-img", args);
}

function exactBacking(disk: string, expected: string): void {
  regular(disk);
  assert.equal(
    readQcow2BackingFile(disk),
    expected,
    `Unexpected backing for ${disk}`,
  );
}

function writeReceipt(path: string, receipt: Receipt): void {
  const temporary = path + ".tmp";
  rmSync(temporary, { force: true });
  writeFileSync(temporary, JSON.stringify(receipt) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  syncFile(temporary);
  renameSync(temporary, path);
  syncFile(dirname(path));
}

function readReceipt(paths: MachinePaths, owner: string): Receipt {
  const path = recoveryPaths(paths, owner).receipt;
  regular(path);
  const receipt = receiptSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  assert.equal(receipt.owner, owner);
  assert.equal(receipt.imageDir, join(paths.images, receipt.buildId));
  return receipt;
}

export async function prepareActiveRoot(
  paths: MachinePaths,
  owner: string,
  source: MachineBootSource,
): Promise<string> {
  const generation = assertExperimentalRootRecoveryAvailable();
  const key = recoveryPaths(paths, owner).active;
  assert(
    !preparingRoots.has(key),
    "Machine root preparation is already running",
  );
  preparingRoots.add(key);
  try {
    return await prepareRoot(paths, owner, source, generation);
  } finally {
    preparingRoots.delete(key);
  }
}

async function prepareRoot(
  paths: MachinePaths,
  owner: string,
  source: MachineBootSource,
  generation: string,
): Promise<string> {
  const files = recoveryPaths(paths, owner);
  const root = ownerPaths(paths, owner).rootDisk;
  assertNoUnresolvedRootRecovery(paths, owner);
  assert.equal(dirname(source.imageDir), paths.images);
  const manifest = join(source.imageDir, "manifest.json");
  regular(manifest);
  const { buildId } = z
    .object({ buildId: z.string() })
    .parse(JSON.parse(readFileSync(manifest, "utf8")));
  assertValidOwner(buildId);
  assert.equal(source.imageDir, join(paths.images, buildId));
  const rootfs = join(source.imageDir, "rootfs.ext4");
  const backing = source.kind === "checkpoint" ? source.path : rootfs;
  if (source.kind === "checkpoint") {
    assert.equal(source.path, root);
    const { VmCheckpoint } = await import("@earendil-works/gondolin");
    assert.equal(VmCheckpoint.load(root).guestAssetBuildId, buildId);
    exactBacking(root, rootfs);
  }
  const [checkpointHash, manifestHash, rootfsHash] = await Promise.all([
    source.kind === "checkpoint"
      ? hashRecoveryFile(root)
      : Promise.resolve(null),
    hashRecoveryFile(manifest),
    hashRecoveryFile(rootfs),
  ]);
  mkdirSync(dirname(files.active), { recursive: true });
  assert.equal(
    realpathSync(dirname(files.active)),
    resolve(dirname(files.active)),
  );
  await qemu(
    "create",
    "-f",
    "qcow2",
    "-F",
    source.kind === "checkpoint" ? "qcow2" : "raw",
    "-b",
    backing,
    files.active,
  );
  regular(files.active);
  syncFile(files.active);
  const stat = lstatSync(files.active, { bigint: true });
  writeReceipt(files.receipt, {
    version: 2,
    generation,
    owner,
    buildId,
    imageDir: source.imageDir,
    serverPid: process.pid,
    qemuPid: null,
    checkpointHash,
    manifestHash,
    rootfsHash,
    dev: String(stat.dev),
    ino: String(stat.ino),
  });
  return files.active;
}

export function recordRootWriter(
  paths: MachinePaths,
  owner: string,
  qemuPid: number | null,
): void {
  assert(qemuPid !== null);
  const receipt = readReceipt(paths, owner);
  assert.equal(receipt.generation, assertExperimentalRootRecoveryAvailable());
  assert.equal(receipt.serverPid, process.pid);
  writeReceipt(recoveryPaths(paths, owner).receipt, { ...receipt, qemuPid });
}

async function commitRoot(
  paths: MachinePaths,
  owner: string,
  receipt: Receipt,
  source: "next" | "temporary",
): Promise<void> {
  const files = recoveryPaths(paths, owner);
  const candidate = files[source];
  regular(candidate);
  syncFile(candidate);
  const stat = lstatSync(candidate, { bigint: true });
  writeReceipt(files.receipt, {
    ...receipt,
    publication: {
      source,
      dev: String(stat.dev),
      ino: String(stat.ino),
      hash: await hashRecoveryFile(candidate),
    },
  });
  renameSync(candidate, ownerPaths(paths, owner).rootDisk);
  syncFile(dirname(candidate));
  clearRootRecovery(paths, owner);
}

export async function publishRootCheckpoint(
  paths: MachinePaths,
  owner: string,
): Promise<void> {
  const receipt = readReceipt(paths, owner);
  assert.equal(receipt.generation, assertExperimentalRootRecoveryAvailable());
  assert.equal(receipt.serverPid, process.pid);
  const candidate = recoveryPaths(paths, owner).next;
  regular(candidate);
  const { VmCheckpoint } = await import("@earendil-works/gondolin");
  assert.equal(VmCheckpoint.load(candidate).guestAssetBuildId, receipt.buildId);
  exactBacking(candidate, join(receipt.imageDir, "rootfs.ext4"));
  await qemu("check", "-f", "qcow2", candidate);
  await commitRoot(paths, owner, receipt, "next");
}

export function clearRootRecovery(paths: MachinePaths, owner: string): void {
  if (!hasOwnerState(paths, owner)) return;
  const files = recoveryPaths(paths, owner);
  const receipt = readReceipt(paths, owner);
  assert.equal(receipt.generation, assertExperimentalRootRecoveryAvailable());
  assert.equal(receipt.serverPid, process.pid);
  for (const path of [
    files.active,
    files.next,
    files.temporary,
    files.receipt + ".tmp",
  ]) {
    rmSync(path, { force: true });
  }
  syncFile(dirname(files.active));
  rmSync(files.receipt, { force: true });
  syncFile(dirname(files.active));
}

function hasOwnerState(paths: MachinePaths, owner: string): boolean {
  const files = recoveryPaths(paths, owner);
  return [...Object.values(files), files.receipt + ".tmp"].some(
    (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined,
  );
}

function recoveryOwners(paths: MachinePaths): string[] {
  if (!existsSync(paths.owners)) return [];
  return readdirSync(paths.owners, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      assertValidOwner(entry.name);
      return hasOwnerState(paths, entry.name) ? [entry.name] : [];
    });
}

export function assertNoUnresolvedRootRecovery(
  paths: MachinePaths,
  owner: string,
): void {
  assert(
    !hasOwnerState(paths, owner),
    "Unresolved experimental disk; operator recovery is required before boot",
  );
}

export function hasExperimentalRootState(paths: MachinePaths): boolean {
  return (
    process.env["MACHINE_ROOT_RECOVERY_FENCED_GENERATION"] !== undefined ||
    recoveryOwners(paths).length > 0
  );
}

export function rootDiskWriter(command: string, disk: string): boolean {
  return (
    /^(?:\S*\/)?qemu-(?:img|system-\S+)(?:\s|$)/.test(command) &&
    (command.includes(`file=${disk},`) ||
      command.includes(` ${disk} `) ||
      command.endsWith(` ${disk}`))
  );
}

export function stopRootCheckpointWriters(paths: MachinePaths): Promise<void> {
  return Promise.resolve().then(() => {
    const owners = recoveryOwners(paths);
    if (owners.length === 0) return;
    const generation = assertExperimentalRootRecoveryAvailable();
    const processes = listProcesses(true);
    for (const owner of owners) {
      const receipt = readReceipt(paths, owner);
      assert.notEqual(
        receipt.generation,
        generation,
        "Previous experimental container generation is not fenced; stop and replace the entire container",
      );
      const files = recoveryPaths(paths, owner);
      const disks = [
        ...Object.values(files),
        ownerPaths(paths, owner).rootDisk,
      ];
      assert(
        !processes.some(({ command }) =>
          disks.some((disk) => rootDiskWriter(command, disk)),
        ),
        "Possible experimental disk writer is still alive; refusing recovery without signaling it",
      );
    }
  });
}

function matchingFile(
  path: string,
  identity: { dev: string; ino: string },
): boolean {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return (
    stat !== undefined &&
    String(stat.dev) === identity.dev &&
    String(stat.ino) === identity.ino
  );
}

async function recoverOwner(paths: MachinePaths, owner: string): Promise<void> {
  const files = recoveryPaths(paths, owner);
  const receipt = readReceipt(paths, owner);
  const root = ownerPaths(paths, owner).rootDisk;
  const rootfs = join(receipt.imageDir, "rootfs.ext4");
  assert.equal(
    await hashRecoveryFile(join(receipt.imageDir, "manifest.json")),
    receipt.manifestHash,
  );
  assert.equal(await hashRecoveryFile(rootfs), receipt.rootfsHash);
  const { VmCheckpoint } = await import("@earendil-works/gondolin");
  const claimed = {
    ...receipt,
    generation: assertExperimentalRootRecoveryAvailable(),
    serverPid: process.pid,
    qemuPid: null,
  };
  const validateBaseline = async () => {
    if (receipt.checkpointHash !== null) {
      assert.equal(await hashRecoveryFile(root), receipt.checkpointHash);
      assert.equal(VmCheckpoint.load(root).guestAssetBuildId, receipt.buildId);
      exactBacking(root, rootfs);
    } else assert(!existsSync(root));
  };
  if (receipt.publication !== undefined) {
    const publication = receipt.publication;
    const candidates = [root, files[publication.source]].filter((path) =>
      matchingFile(path, publication),
    );
    assert.equal(
      candidates.length,
      1,
      "No unique journaled checkpoint publication",
    );
    const candidate = candidates[0];
    assert(candidate !== undefined);
    assert.equal(await hashRecoveryFile(candidate), publication.hash);
    assert.equal(
      VmCheckpoint.load(candidate).guestAssetBuildId,
      receipt.buildId,
    );
    exactBacking(candidate, rootfs);
    await qemu("check", "-f", "qcow2", candidate);
    if (candidate !== root) await validateBaseline();
    writeReceipt(files.receipt, claimed);
    if (candidate !== root) renameSync(candidate, root);
    syncFile(dirname(root));
    clearRootRecovery(paths, owner);
    return;
  }
  await validateBaseline();
  const candidates = [files.active, files.next].filter((path) =>
    matchingFile(path, receipt),
  );
  assert.equal(
    candidates.length,
    1,
    "No unique receipt-matching active or staged disk",
  );
  const candidate = candidates[0];
  assert(candidate !== undefined);
  regular(candidate);
  const backing = readQcow2BackingFile(candidate);
  assert(
    backing === rootfs || (receipt.checkpointHash !== null && backing === root),
    "Unexpected active or staged backing",
  );
  await qemu("check", "-f", "qcow2", candidate);
  writeReceipt(files.receipt, claimed);
  rmSync(files.temporary, { force: true });
  await copyFile(candidate, files.temporary, constants.COPYFILE_FICLONE);
  await qemu(
    "rebase",
    "-f",
    "qcow2",
    "-F",
    "raw",
    "-b",
    rootfs,
    files.temporary,
  );
  await qemu("check", "-f", "qcow2", files.temporary);
  VmCheckpoint.writeTrailer(files.temporary, {
    version: 1,
    name: owner,
    createdAt: new Date().toISOString(),
    diskFile: "root.qcow2",
    guestAssetBuildId: receipt.buildId,
    snapshotKind: "disk",
    createdWithVmm: "qemu",
    compatibleVmm: ["qemu"],
  });
  assert.equal(
    VmCheckpoint.load(files.temporary).guestAssetBuildId,
    receipt.buildId,
  );
  await commitRoot(paths, owner, claimed, "temporary");
}

export async function recoverRootDisks(
  paths: MachinePaths,
  logger: Logger,
): Promise<void> {
  try {
    await stopRootCheckpointWriters(paths);
  } catch (error) {
    logger.warn(
      { err: error },
      "Experimental writer fencing refused; no disk recovery or cleanup is safe",
    );
    throw error;
  }
  for (const owner of recoveryOwners(paths)) {
    try {
      await recoverOwner(paths, owner);
      logger.info(
        { owner },
        "Recovered an experimental machine disk after fenced container replacement",
      );
    } catch (error) {
      logger.warn(
        { err: error, owner },
        "Experimental owner recovery refused; preserved all candidates and last checkpoint for operator intervention",
      );
    }
  }
}
