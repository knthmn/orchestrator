import { readFile as nodeReadFile } from "node:fs/promises";

import { readContainerMemory } from "@/server/metrics/memory";

export type SystemMetrics = {
  containerMemoryBytes?: number;
  hostSwapBytes?: number;
};

export type SystemMetricsOptions = {
  readFile?: (path: string) => Promise<string>;
  platform?: NodeJS.Platform;
};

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
  const [container, hostSwapBytes] = await Promise.all([
    readContainerMemory(readFile),
    readSwap(readFile),
  ]);
  return {
    ...(container === undefined
      ? {}
      : { containerMemoryBytes: container.usedBytes }),
    ...(hostSwapBytes === undefined ? {} : { hostSwapBytes }),
  };
}
