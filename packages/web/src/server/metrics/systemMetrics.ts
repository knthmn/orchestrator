import { readFile as nodeReadFile } from "node:fs/promises";
import { posix } from "node:path";

export type SystemMetrics = {
  containerMemoryBytes?: number;
  hostSwapBytes?: number;
};

export type SystemMetricsOptions = {
  readFile?: (path: string) => Promise<string>;
  platform?: NodeJS.Platform;
};

function decodeMountPath(value: string): string {
  return value.replace(/\\(040|011|012|134)/g, (_, octal: string) =>
    String.fromCharCode(Number.parseInt(octal, 8)),
  );
}

function memoryPath(cgroup: string, mountinfo: string): string | undefined {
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
    return posix.join(point, relative, "memory.current");
  }
}

async function readMemory(readFile: (path: string) => Promise<string>) {
  try {
    const [cgroup, mounts] = await Promise.all([
      readFile("/proc/self/cgroup"),
      readFile("/proc/self/mountinfo"),
    ]);
    const path = memoryPath(cgroup, mounts);
    if (path === undefined) return;
    const text = (await readFile(path)).trim();
    if (!/^\d+$/.test(text)) return;
    const value = Number(text);
    if (Number.isSafeInteger(value)) return value;
  } catch {
    return;
  }
}

async function readSwap(readFile: (path: string) => Promise<string>) {
  try {
    const meminfo = await readFile("/proc/meminfo");
    const totalText = /^SwapTotal:\s+(\d+)\s+kB\s*$/m.exec(meminfo)?.[1];
    const freeText = /^SwapFree:\s+(\d+)\s+kB\s*$/m.exec(meminfo)?.[1];
    if (totalText === undefined || freeText === undefined) return;
    const total = Number(totalText) * 1024;
    const free = Number(freeText) * 1024;
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(free)) return;
    if (free > total) return;
    return total - free;
  } catch {
    return;
  }
}

export async function readSystemMetrics(
  options: SystemMetricsOptions = {},
): Promise<SystemMetrics> {
  if ((options.platform ?? process.platform) !== "linux") return {};
  const readFile = options.readFile ?? ((path) => nodeReadFile(path, "utf8"));
  const [containerMemoryBytes, hostSwapBytes] = await Promise.all([
    readMemory(readFile),
    readSwap(readFile),
  ]);
  return {
    ...(containerMemoryBytes === undefined ? {} : { containerMemoryBytes }),
    ...(hostSwapBytes === undefined ? {} : { hostSwapBytes }),
  };
}
