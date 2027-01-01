export type MachineStatus = {
  state: "off" | "queued" | "starting" | "on" | "saving";
  sampledAt?: number;
  memoryUsedBytes?: number;
  memoryTotalBytes?: number;
  cpuPercent?: number;
};

type CpuTimes = { busy: number; total: number };

export type MachineSample = {
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  cpu: CpuTimes;
};

const SAMPLE_MAX_BYTES = 16_384;

export const SAMPLE_COMMAND = [
  "/bin/sh",
  "-c",
  `/usr/bin/timeout 3 /bin/cat /proc/meminfo /proc/stat | /usr/bin/head -c ${String(SAMPLE_MAX_BYTES)}`,
];

export function parseSample(output: string): MachineSample | undefined {
  if (output.length > SAMPLE_MAX_BYTES) return undefined;
  const meminfo = new Map<string, number>();
  let cpu: CpuTimes | undefined;
  for (const line of output.split("\n")) {
    const memory = /^(\w+):\s+(\d+) kB$/.exec(line);
    if (memory?.[1] !== undefined && memory[2] !== undefined) {
      meminfo.set(memory[1], Number(memory[2]) * 1024);
      continue;
    }
    if (cpu === undefined && line.startsWith("cpu ")) {
      const fields = line.trim().split(/\s+/).slice(1, 9).map(Number);
      if (fields.length < 4 || fields.some((field) => !Number.isFinite(field)))
        continue;
      const total = fields.reduce((sum, field) => sum + field, 0);
      const idle = (fields[3] ?? 0) + (fields[4] ?? 0);
      cpu = { busy: total - idle, total };
    }
  }
  const total = meminfo.get("MemTotal");
  const available = meminfo.get("MemAvailable");
  if (total === undefined || available === undefined || cpu === undefined)
    return undefined;
  return {
    memoryUsedBytes: Math.max(0, total - available),
    memoryTotalBytes: total,
    cpu,
  };
}

export function cpuPercent(
  previous: CpuTimes | undefined,
  current: CpuTimes,
): number | undefined {
  if (previous === undefined) return undefined;
  const total = current.total - previous.total;
  const busy = current.busy - previous.busy;
  if (total <= 0 || busy < 0) return undefined;
  return Math.min(100, Math.max(0, (busy / total) * 100));
}
