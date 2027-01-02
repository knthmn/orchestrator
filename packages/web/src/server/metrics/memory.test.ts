import { describe, expect, it } from "vite-plus/test";

import { readFreeMemory, readOutOfMemoryKills } from "./memory";

const GIB = 1024 ** 3;

function files(content: Record<string, string>) {
  const all: Record<string, string> = {
    "/proc/self/cgroup": "0::/\n",
    "/proc/self/mountinfo":
      "30 20 0:25 / /sys/fs/cgroup rw - cgroup2 cgroup rw\n",
    "/proc/meminfo": "MemTotal: 9 kB\nMemAvailable:    2048 kB\n",
    "/proc/vmstat": "nr_free_pages 1\noom_kill 7\n",
    ...content,
  };
  return (path: string) => {
    const value = all[path];
    return value === undefined
      ? Promise.reject(new Error("Unavailable"))
      : Promise.resolve(value);
  };
}

describe("readFreeMemory", () => {
  it("counts droppable file cache as free under the container's limit", async () => {
    const readFile = files({
      "/sys/fs/cgroup/memory.current": `${String(3 * GIB)}\n`,
      "/sys/fs/cgroup/memory.max": `${String(4 * GIB)}\n`,
      "/sys/fs/cgroup/memory.stat": `anon 5\ninactive_file ${String(GIB)}\nactive_file ${String(GIB)}\n`,
    });
    expect(await readFreeMemory(readFile)).toBe(3 * GIB);
  });

  it("uses the host's available memory without a limit or a cgroup", async () => {
    const unlimited = files({
      "/sys/fs/cgroup/memory.current": "1\n",
      "/sys/fs/cgroup/memory.max": "max\n",
    });
    expect(await readFreeMemory(unlimited)).toBe(2048 * 1024);
    expect(await readFreeMemory(files({}))).toBe(2048 * 1024);
  });

  it("is unknown when nothing is readable", async () => {
    expect(
      await readFreeMemory(() => Promise.reject(new Error("Unavailable"))),
    ).toBeUndefined();
  });
});

describe("readOutOfMemoryKills", () => {
  it("prefers the container's count to the host's", async () => {
    const readFile = files({
      "/sys/fs/cgroup/memory.events": "oom 4\noom_kill 2\n",
    });
    expect(await readOutOfMemoryKills(readFile)).toBe(2);
    expect(await readOutOfMemoryKills(files({}))).toBe(7);
  });
});
