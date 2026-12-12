import { execFileSync } from "node:child_process";
import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";

const QCOW2_MAGIC = 0x514649fb;
const MAX_BACKING_PATH_BYTES = 4096;

function isInside(directory: string, path: string): boolean {
  const inside = relative(directory, path);
  return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
}

export function readQcow2BackingFile(path: string): string | undefined {
  const fd = openSync(path, "r");
  try {
    const header = Buffer.alloc(20);
    if (readSync(fd, header, 0, header.length, 0) < header.length) {
      return undefined;
    }
    if (header.readUInt32BE(0) !== QCOW2_MAGIC) {
      return undefined;
    }
    const offset = header.readBigUInt64BE(8);
    const size = header.readUInt32BE(16);
    if (offset === 0n || size === 0 || size > MAX_BACKING_PATH_BYTES) {
      return undefined;
    }
    const name = Buffer.alloc(size);
    readSync(fd, name, 0, size, Number(offset));
    return name.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export function removeOrphanedFiles(
  machinesRoot: string,
  machinesTemp: string,
  sharedTemp = process.platform === "darwin" ? "/tmp" : tmpdir(),
): string[] {
  const removed: string[] = [];
  for (const name of readdirSync(machinesTemp)) {
    if (name.startsWith("gondolin-")) {
      const path = join(machinesTemp, name);
      rmSync(path, { recursive: true, force: true });
      removed.push(path);
    }
  }
  if (sharedTemp === machinesTemp) {
    return removed;
  }
  for (const name of readdirSync(sharedTemp)) {
    if (!/^gondolin-disk-[0-9a-f]+\.qcow2$/.test(name)) {
      continue;
    }
    const path = join(sharedTemp, name);
    let backing: string | undefined;
    try {
      backing = readQcow2BackingFile(path);
    } catch {
      continue;
    }
    if (backing !== undefined && isInside(machinesRoot, backing)) {
      rmSync(path, { force: true });
      removed.push(path);
    }
  }
  return removed;
}

type ProcessInfo = { pid: number; command: string };

export function listProcesses(strict = false): ProcessInfo[] {
  if (process.platform === "linux") {
    return readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .flatMap((name) => {
        try {
          const command = readFileSync(`/proc/${name}/cmdline`, "utf8")
            .split("\0")
            .filter((arg) => arg !== "")
            .join(" ");
          return [{ pid: Number(name), command }];
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (strict && code !== "ENOENT" && code !== "ESRCH") throw error;
          return [];
        }
      });
  }
  return execFileSync("ps", ["-axwwo", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      return match?.[1] === undefined || match[2] === undefined
        ? []
        : [{ pid: Number(match[1]), command: match[2] }];
    });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stopOrphanedVms(
  imagesDir: string,
  processes?: ProcessInfo[],
  kill: (pid: number) => void = (pid) => process.kill(pid, "SIGKILL"),
  conservative = false,
): number[] {
  const program = /^(?:\S*\/)?qemu-system-\S+(?:\s|$)/;
  const usesImages = new RegExp(`(?:^|[\\s=,])${escapeRegExp(imagesDir)}/`);
  const stopped: number[] = [];
  for (const { pid, command } of processes ?? listProcesses(conservative)) {
    if (
      pid === process.pid ||
      !program.test(command) ||
      !usesImages.test(command)
    ) {
      continue;
    }
    if (conservative) {
      throw new Error(
        "Possible VM writer is still alive; refusing experimental cleanup without signaling it",
      );
    }
    try {
      kill(pid);
      stopped.push(pid);
    } catch {
      continue;
    }
  }
  return stopped;
}

export async function waitForStoppedVms(
  pids: readonly number[],
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (pids.some(isAlive)) {
    if (Date.now() >= deadline)
      throw new Error(
        "VM writers did not exit; refusing disk recovery and cleanup",
      );
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readHolder(lockFile: string): number | undefined {
  try {
    const holder = Number(readFileSync(lockFile, "utf8").trim());
    return Number.isInteger(holder) && holder > 0 ? holder : undefined;
  } catch {
    return undefined;
  }
}

export function claimDataDir(
  lockFile: string,
  pid: number = process.pid,
  alive: (pid: number) => boolean = isAlive,
  conservative = false,
): number | undefined {
  for (let attempt = 0; ; attempt++) {
    try {
      writeFileSync(lockFile, `${String(pid)}\n`, { flag: "wx" });
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const holder = readHolder(lockFile);
    if (conservative) return holder ?? -1;
    if (holder === pid) return undefined;
    if (holder !== undefined && alive(holder)) return holder;
    if (attempt > 0) return holder ?? -1;
    rmSync(lockFile, { force: true });
  }
}

export function releaseDataDir(
  lockFile: string,
  pid: number = process.pid,
): void {
  if (readHolder(lockFile) === pid) rmSync(lockFile, { force: true });
}
