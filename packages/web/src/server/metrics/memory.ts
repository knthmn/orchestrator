import { readFile as nodeReadFile } from "node:fs/promises";
import { posix } from "node:path";

export type ReadFile = (path: string) => Promise<string>;

export type ContainerMemory = {
  usedBytes: number;
  limitBytes?: number;
  cacheBytes: number;
};

const readText: ReadFile = (path) => nodeReadFile(path, "utf8");

function decodeMountPath(value: string): string {
  return value.replace(/\\(040|011|012|134)/g, (_, octal: string) =>
    String.fromCharCode(Number.parseInt(octal, 8)),
  );
}

function cgroupFolder(cgroup: string, mountinfo: string): string | undefined {
  const membership = cgroup
    .split("\n")
    .find((line) => line.startsWith("0::"))
    ?.slice(3);
  if (membership === undefined || !membership.startsWith("/")) return;
  if (membership.split("/").includes("..")) return;
  const mounts = mountinfo.split("\n").flatMap((line) => {
    const [mount, filesystem] = line.split(" - ");
    if (filesystem?.split(" ")[0] !== "cgroup2") return [];
    const fields = mount?.split(" ");
    const root = fields?.[3];
    const point = fields?.[4];
    if (root === undefined || point === undefined) return [];
    return [{ root: decodeMountPath(root), point: decodeMountPath(point) }];
  });
  mounts.sort((a, b) => b.root.length - a.root.length);
  for (const { root, point } of mounts) {
    if (!root.startsWith("/") || !point.startsWith("/")) continue;
    let relative: string;
    if (membership === "/" || membership === root) relative = "";
    else if (root === "/") relative = membership.slice(1);
    else if (membership.startsWith(`${root}/`))
      relative = membership.slice(root.length + 1);
    else continue;
    return posix.join(point, relative);
  }
}

async function readCgroupFile(
  name: string,
  readFile: ReadFile,
): Promise<string | undefined> {
  try {
    const [cgroup, mounts] = await Promise.all([
      readFile("/proc/self/cgroup"),
      readFile("/proc/self/mountinfo"),
    ]);
    const folder = cgroupFolder(cgroup, mounts);
    return folder === undefined
      ? undefined
      : await readFile(posix.join(folder, name));
  } catch {
    return;
  }
}

function count(text: string | undefined): number | undefined {
  if (text === undefined || !/^\d+$/.test(text.trim())) return;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}

function field(text: string | undefined, name: string): number | undefined {
  const line = text?.split("\n").find((row) => row.startsWith(`${name} `));
  return count(line?.slice(name.length + 1));
}

export async function readContainerMemory(
  readFile: ReadFile = readText,
): Promise<ContainerMemory | undefined> {
  const [current, max, stat] = await Promise.all([
    readCgroupFile("memory.current", readFile),
    readCgroupFile("memory.max", readFile),
    readCgroupFile("memory.stat", readFile),
  ]);
  const usedBytes = count(current);
  if (usedBytes === undefined) return;
  const limitBytes = count(max);
  return {
    usedBytes,
    ...(limitBytes === undefined ? {} : { limitBytes }),
    cacheBytes:
      (field(stat, "active_file") ?? 0) + (field(stat, "inactive_file") ?? 0),
  };
}

export async function readHostAvailableMemory(
  readFile: ReadFile = readText,
): Promise<number | undefined> {
  try {
    const meminfo = await readFile("/proc/meminfo");
    const kilobytes = count(
      /^MemAvailable:\s+(\d+)\s+kB\s*$/m.exec(meminfo)?.[1],
    );
    return kilobytes === undefined ? undefined : kilobytes * 1024;
  } catch {
    return;
  }
}

export async function readFreeMemory(
  readFile: ReadFile = readText,
): Promise<number | undefined> {
  const container = await readContainerMemory(readFile);
  if (container?.limitBytes === undefined)
    return readHostAvailableMemory(readFile);
  const { limitBytes, usedBytes, cacheBytes } = container;
  return Math.max(0, limitBytes - Math.max(0, usedBytes - cacheBytes));
}

export async function readOutOfMemoryKills(
  readFile: ReadFile = readText,
): Promise<number | undefined> {
  const events = await readCgroupFile("memory.events", readFile);
  const kills = field(events, "oom_kill");
  if (kills !== undefined) return kills;
  try {
    return field(await readFile("/proc/vmstat"), "oom_kill");
  } catch {
    return;
  }
}
