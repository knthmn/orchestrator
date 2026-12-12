// @vitest-environment node

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { lstat as asyncStat, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { listProcesses } from "./leftovers.ts";
import { machinePaths, ownerPaths, type MachinePaths } from "./paths.ts";
import {
  assertExperimentalRootRecoveryAvailable,
  assertNoUnresolvedRootRecovery,
  clearRootRecovery,
  hashRecoveryFile,
  hasExperimentalRootState,
  prepareActiveRoot,
  publishRootCheckpoint,
  recoverRootDisks,
  recoveryPaths,
  rootDiskWriter,
  stopRootCheckpointWriters,
} from "./rootRecovery.ts";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: vi.fn(actual.renameSync),
    rmSync: vi.fn(actual.rmSync),
  };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, open: vi.fn(actual.open), lstat: vi.fn(actual.lstat) };
});
vi.mock("./leftovers.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./leftovers.ts")>()),
  listProcesses: vi.fn(() => []),
}));
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: vi.fn(
    (
      _file: string,
      _args: string[],
      callback: (error: Error | null, stdout: string, stderr: string) => void,
    ) => {
      queueMicrotask(() => {
        callback(null, "", "");
      });
      return {};
    },
  ),
}));
vi.mock("@earendil-works/gondolin", () => ({
  VmCheckpoint: {
    load: vi.fn(() => ({ guestAssetBuildId: "image-a" })),
    writeTrailer: vi.fn(),
  },
}));

const logger = pino({ level: "silent" });
const previousGeneration = "4fdbe495-03e7-40ca-8da3-3e61c9e2de98";
const generation = "d4c89d7a-9bdd-4f21-a530-36d753f6020c";
const platform = Object.getOwnPropertyDescriptor(process, "platform");
if (platform === undefined)
  throw new Error("Missing process platform descriptor");
const sha = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");

function qcow(backing: string, content = "") {
  const header = Buffer.alloc(72);
  header.writeUInt32BE(0x514649fb, 0);
  const name = Buffer.from(backing);
  header.writeBigUInt64BE(72n, 8);
  header.writeUInt32BE(name.length, 16);
  return Buffer.concat([header, name, Buffer.from(content)]);
}

describe("experimental root recovery", () => {
  let data: string;
  let paths: MachinePaths;
  let root: string;
  let rootfs: string;
  let baseline: Buffer;

  beforeEach(() => {
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    vi.stubEnv("MACHINE_ROOT_RECOVERY_FENCED_GENERATION", generation);
    vi.mocked(listProcesses).mockReturnValue([]);
    data = realpathSync(mkdtempSync(join(tmpdir(), "root-recovery-test-")));
    paths = machinePaths(data);
    root = ownerPaths(paths, "owner-a").rootDisk;
    rootfs = join(paths.images, "image-a", "rootfs.ext4");
    mkdirSync(join(paths.images, "image-a"), { recursive: true });
    mkdirSync(join(paths.owners, "owner-a"), { recursive: true });
    writeFileSync(
      join(paths.images, "image-a", "manifest.json"),
      JSON.stringify({ buildId: "image-a" }),
    );
    writeFileSync(rootfs, "immutable-image");
    baseline = qcow(rootfs, "last-known-good");
    writeFileSync(root, baseline);
  });
  afterEach(async () => {
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    vi.mocked(renameSync).mockImplementation(actual.renameSync);
    vi.mocked(rmSync).mockImplementation(actual.rmSync);
    Object.defineProperty(process, "platform", platform);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    rmSync(data, { recursive: true, force: true });
  });

  function receipt(overrides: Record<string, unknown> = {}) {
    const files = recoveryPaths(paths, "owner-a");
    if (!existsSync(files.active))
      writeFileSync(files.active, qcow(rootfs, "flushed"));
    const stat = lstatSync(files.active, { bigint: true });
    const value = {
      version: 2,
      generation: previousGeneration,
      owner: "owner-a",
      buildId: "image-a",
      imageDir: join(paths.images, "image-a"),
      serverPid: process.pid,
      qemuPid: null,
      dev: String(stat.dev),
      ino: String(stat.ino),
      checkpointHash: sha(baseline),
      manifestHash: sha(
        readFileSync(join(paths.images, "image-a", "manifest.json")),
      ),
      rootfsHash: sha(readFileSync(rootfs)),
      ...overrides,
    };
    writeFileSync(files.receipt, JSON.stringify(value));
    return value;
  }

  async function expectRefused(global = true) {
    const files = recoveryPaths(paths, "owner-a");
    const savedReceipt = existsSync(files.receipt)
      ? readFileSync(files.receipt)
      : undefined;
    if (global) await expect(recoverRootDisks(paths, logger)).rejects.toThrow();
    else await expect(recoverRootDisks(paths, logger)).resolves.toBeUndefined();
    expect(() => {
      assertNoUnresolvedRootRecovery(paths, "owner-a");
    }).toThrow("Unresolved");
    expect(readFileSync(root)).toEqual(baseline);
    if (savedReceipt) expect(readFileSync(files.receipt)).toEqual(savedReceipt);
  }

  it("requires Linux and a valid operator generation before new boot I/O", async () => {
    expect(assertExperimentalRootRecoveryAvailable()).toBe(generation);
    Object.defineProperty(process, "platform", {
      ...platform,
      value: "darwin",
    });
    expect(() => assertExperimentalRootRecoveryAvailable()).toThrow("Linux");
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    vi.stubEnv("MACHINE_ROOT_RECOVERY_FENCED_GENERATION", undefined);
    await expect(
      prepareActiveRoot(paths, "new-owner", {
        kind: "image",
        imageDir: join(paths.images, "image-a"),
      }),
    ).rejects.toThrow();
    expect(existsSync(join(paths.owners, "new-owner"))).toBe(false);
    vi.stubEnv("MACHINE_ROOT_RECOVERY_FENCED_GENERATION", "not-a-uuid");
    expect(() => assertExperimentalRootRecoveryAvailable()).toThrow();
  });

  it("refuses same-generation recovery, including the unrecorded-PID window", async () => {
    receipt({ generation });
    await expectRefused();
  });

  it("permits quiescence only after a different container generation", async () => {
    receipt();
    await expect(stopRootCheckpointWriters(paths)).resolves.toBeUndefined();
    expect(listProcesses).toHaveBeenCalledWith(true);
  });

  it("never signals a command-matching process, even with a recorded PID", async () => {
    receipt({ qemuPid: 12345 });
    vi.mocked(listProcesses).mockReturnValue([
      {
        pid: 12345,
        command: `qemu-system-x86_64 -drive file=${recoveryPaths(paths, "owner-a").active},format=qcow2 -kernel ${paths.images}/image-a/vmlinuz-virt`,
      },
    ]);
    const kill = vi.spyOn(process, "kill");
    await expect(stopRootCheckpointWriters(paths)).rejects.toThrow(
      "without signaling",
    );
    expect(kill).not.toHaveBeenCalled();
    await expectRefused();
  });

  it("refuses a possible unrecorded qemu-img writer without signaling it", async () => {
    receipt();
    vi.mocked(listProcesses).mockReturnValue([
      {
        pid: 12345,
        command: `qemu-img resize ${recoveryPaths(paths, "owner-a").active} 2G`,
      },
    ]);
    const kill = vi.spyOn(process, "kill");
    await expectRefused();
    expect(kill).not.toHaveBeenCalled();
  });

  it("leaves legacy owners outside experimental fencing", async () => {
    vi.stubEnv("MACHINE_ROOT_RECOVERY_FENCED_GENERATION", undefined);
    expect(hasExperimentalRootState(paths)).toBe(false);
    await expect(recoverRootDisks(paths, logger)).resolves.toBeUndefined();
    expect(() => {
      clearRootRecovery(paths, "owner-a");
    }).not.toThrow();
  });

  it("preserves malformed and unsupported receipts instead of falling back", async () => {
    receipt({ version: 1 });
    await expectRefused();
    writeFileSync(recoveryPaths(paths, "owner-a").receipt, "not json");
    await expectRefused();
  });

  it("preserves another owner's receipt and an outside image path", async () => {
    receipt({ owner: "owner-b" });
    await expectRefused();
    receipt({ imageDir: "/outside/image-a" });
    await expectRefused();
  });

  it("preserves a receipt symlink and its unrelated target", async () => {
    const target = join(data, "unrelated");
    writeFileSync(target, "unrelated");
    symlinkSync(target, recoveryPaths(paths, "owner-a").receipt);
    await expectRefused();
    expect(readFileSync(target, "utf8")).toBe("unrelated");
  });

  it("treats broken experimental symlinks as unresolved state", async () => {
    symlinkSync(join(data, "missing"), recoveryPaths(paths, "owner-a").active);
    vi.stubEnv("MACHINE_ROOT_RECOVERY_FENCED_GENERATION", undefined);
    expect(hasExperimentalRootState(paths)).toBe(true);
    await expectRefused();
  });

  it("preserves an unidentified active disk", async () => {
    writeFileSync(recoveryPaths(paths, "owner-a").active, "unidentified");
    await expectRefused();
    expect(readFileSync(recoveryPaths(paths, "owner-a").active, "utf8")).toBe(
      "unidentified",
    );
  });

  it("fails closed when the candidate is missing, corrupt or wrong-backed", async () => {
    receipt();
    rmSync(recoveryPaths(paths, "owner-a").active);
    await expectRefused(false);
    receipt();
    writeFileSync(recoveryPaths(paths, "owner-a").active, "invalid");
    await expectRefused(false);
    writeFileSync(
      recoveryPaths(paths, "owner-a").active,
      qcow("/other/rootfs"),
    );
    await expectRefused(false);
  });

  it("refuses image-content changes even when its path is unchanged", async () => {
    receipt();
    writeFileSync(rootfs, "different-image");
    await expectRefused(false);
  });

  it("keeps an invalid experimental owner blocked without blocking unrelated legacy owners", async () => {
    receipt();
    rmSync(recoveryPaths(paths, "owner-a").active);
    await recoverRootDisks(paths, logger);
    expect(() => {
      assertNoUnresolvedRootRecovery(paths, "owner-a");
    }).toThrow();
    expect(() => {
      assertNoUnresolvedRootRecovery(paths, "legacy-owner");
    }).not.toThrow();
    expect(readFileSync(root)).toEqual(baseline);
  });

  it("recovers an intact candidate and clears its receipt last", async () => {
    receipt();
    const expected = readFileSync(recoveryPaths(paths, "owner-a").active);
    await recoverRootDisks(paths, logger);
    expect(readFileSync(root)).toEqual(expected);
    expect(existsSync(recoveryPaths(paths, "owner-a").receipt)).toBe(false);
    expect(existsSync(recoveryPaths(paths, "owner-a").temporary)).toBe(false);
  });

  function publication(source: "next" | "temporary", path: string) {
    const stat = lstatSync(path, { bigint: true });
    return {
      source,
      dev: String(stat.dev),
      ino: String(stat.ino),
      hash: sha(readFileSync(path)),
    };
  }

  it("finishes a publication interrupted before root rename", async () => {
    const files = recoveryPaths(paths, "owner-a");
    writeFileSync(files.next, qcow(rootfs, "published"));
    const expected = readFileSync(files.next);
    receipt({ publication: publication("next", files.next) });
    await recoverRootDisks(paths, logger);
    expect(readFileSync(root)).toEqual(expected);
    expect(existsSync(files.receipt)).toBe(false);
  });

  it("recognizes published root after rename without comparing the obsolete baseline hash", async () => {
    const files = recoveryPaths(paths, "owner-a");
    writeFileSync(files.next, qcow(rootfs, "published"));
    const journal = publication("next", files.next);
    receipt({ publication: journal });
    renameSync(files.next, root);
    const expected = readFileSync(root);
    await recoverRootDisks(paths, logger);
    expect(readFileSync(root)).toEqual(expected);
    expect(existsSync(files.receipt)).toBe(false);
  });

  it("finishes a journaled recovery helper temporary", async () => {
    const files = recoveryPaths(paths, "owner-a");
    writeFileSync(files.temporary, qcow(rootfs, "recovered"));
    const expected = readFileSync(files.temporary);
    receipt({ publication: publication("temporary", files.temporary) });
    await recoverRootDisks(paths, logger);
    expect(readFileSync(root)).toEqual(expected);
    expect(existsSync(files.temporary)).toBe(false);
  });

  it("preserves the last checkpoint when a publication hash is invalid", async () => {
    const files = recoveryPaths(paths, "owner-a");
    writeFileSync(files.next, qcow(rootfs, "published"));
    receipt({
      publication: { ...publication("next", files.next), hash: "wrong" },
    });
    await expectRefused(false);
    expect(existsSync(files.next)).toBe(true);
  });

  it("publishes only the current generation and process", async () => {
    const files = recoveryPaths(paths, "owner-a");
    receipt();
    writeFileSync(files.next, qcow(rootfs, "new checkpoint"));
    await expect(publishRootCheckpoint(paths, "owner-a")).rejects.toThrow();
    expect(readFileSync(root)).toEqual(baseline);
    receipt({ generation });
    await publishRootCheckpoint(paths, "owner-a");
    expect(existsSync(files.receipt)).toBe(false);
    expect(readFileSync(root)).toEqual(qcow(rootfs, "new checkpoint"));
  });

  it.each(["before-rename", "after-rename", "during-cleanup"])(
    "finishes a publication interrupted %s",
    async (point) => {
      const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
      const files = recoveryPaths(paths, "owner-a");
      receipt({ generation });
      const expected = qcow(rootfs, "durable publication");
      writeFileSync(files.next, expected);
      vi.mocked(renameSync).mockImplementation((source, destination) => {
        if (point === "before-rename" && destination === root)
          throw new Error("simulated crash");
        actual.renameSync(source, destination);
      });
      vi.mocked(rmSync).mockImplementation((path, options) => {
        if (
          (point === "after-rename" && path === files.active) ||
          (point === "during-cleanup" && path === files.receipt)
        )
          throw new Error("simulated crash");
        actual.rmSync(path, options);
      });
      await expect(publishRootCheckpoint(paths, "owner-a")).rejects.toThrow(
        "simulated crash",
      );
      expect(JSON.parse(readFileSync(files.receipt, "utf8"))).toMatchObject({
        publication: { hash: sha(expected) },
      });
      expect(readFileSync(root)).toEqual(
        point === "before-rename" ? baseline : expected,
      );
      vi.mocked(renameSync).mockImplementation(actual.renameSync);
      vi.mocked(rmSync).mockImplementation(actual.rmSync);
      vi.stubEnv(
        "MACHINE_ROOT_RECOVERY_FENCED_GENERATION",
        "7d455bb1-737b-4fe7-9774-6349300ed1b0",
      );
      await recoverRootDisks(paths, logger);
      expect(readFileSync(root)).toEqual(expected);
      expect(existsSync(files.receipt)).toBe(false);
      expect(existsSync(files.active)).toBe(false);
    },
  );

  it("refuses an invalid next checkpoint before journaling or root rename", async () => {
    const files = recoveryPaths(paths, "owner-a");
    receipt({ generation });
    const originalReceipt = readFileSync(files.receipt);
    writeFileSync(files.next, "invalid checkpoint");
    await expect(publishRootCheckpoint(paths, "owner-a")).rejects.toThrow();
    expect(readFileSync(root)).toEqual(baseline);
    expect(readFileSync(files.receipt)).toEqual(originalReceipt);
  });

  it("bounds hashing to one active file", async () => {
    const actual =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises",
      );
    const second = join(data, "second-input");
    writeFileSync(second, "second");
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(open).mockImplementationOnce(async (path, flags, mode) => {
      await barrier;
      return actual.open(path, flags, mode);
    });
    const firstHash = hashRecoveryFile(rootfs);
    const secondHash = hashRecoveryFile(second);
    await new Promise((resolve) => setImmediate(resolve));
    expect(open).toHaveBeenCalledTimes(1);
    release();
    await expect(firstHash).resolves.toBe(sha("immutable-image"));
    await expect(secondHash).resolves.toBe(sha("second"));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("rejects a file changed during full-content validation", async () => {
    const actual =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises",
      );
    vi.mocked(asyncStat).mockImplementationOnce(async (path, options) => {
      writeFileSync(path, "mutated while hashing");
      return actual.lstat(path, options);
    });
    await expect(hashRecoveryFile(rootfs)).rejects.toThrow(
      "File replaced while hashing",
    );
  });

  it("deduplicates only in-flight async full-file hashes", async () => {
    const path = join(data, "hash-input");
    writeFileSync(path, Buffer.alloc(4 * 1024 * 1024, 17));
    const first = hashRecoveryFile(path);
    expect(hashRecoveryFile(path)).toBe(first);
    let yielded = false;
    setImmediate(() => {
      yielded = true;
    });
    expect(await first).toBe(sha(readFileSync(path)));
    expect(yielded).toBe(true);
    writeFileSync(path, "changed");
    expect(await hashRecoveryFile(path)).toBe(sha("changed"));
  });

  it("does not poison the hash queue after a failed or symlinked file", async () => {
    const missing = join(data, "missing");
    await expect(hashRecoveryFile(missing)).rejects.toThrow();
    writeFileSync(missing, "now present");
    expect(await hashRecoveryFile(missing)).toBe(sha("now present"));
    const link = join(data, "hash-link");
    symlinkSync(missing, link);
    await expect(hashRecoveryFile(link)).rejects.toThrow("regular file");
  });

  it("uses disk-command matches only as conservative vetoes", () => {
    expect(
      rootDiskWriter(
        "qemu-img resize /owned/root.active.qcow2 2G",
        "/owned/root.active.qcow2",
      ),
    ).toBe(true);
    expect(
      rootDiskWriter(
        "qemu-img resize /owned/root.active.qcow2-extra 2G",
        "/owned/root.active.qcow2",
      ),
    ).toBe(false);
    expect(
      rootDiskWriter(
        "cat /owned/root.active.qcow2",
        "/owned/root.active.qcow2",
      ),
    ).toBe(false);
  });
});
