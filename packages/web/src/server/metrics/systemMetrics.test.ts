import { describe, expect, it, vi } from "vite-plus/test";

import { readSystemMetrics } from "./systemMetrics";

function files(overrides: Record<string, string> = {}) {
  const content: Record<string, string> = {
    "/proc/self/cgroup": "0::/services/server\n",
    "/proc/self/mountinfo":
      "30 20 0:25 / /sys/fs/cgroup rw - cgroup2 cgroup rw\n",
    "/sys/fs/cgroup/services/server/memory.current": "4096\n",
    "/proc/meminfo": "SwapTotal: 100 kB\nSwapFree: 60 kB\n",
    ...overrides,
  };
  return vi.fn((path: string) => {
    const value = content[path];
    if (value === undefined) return Promise.reject(new Error("Unavailable"));
    return Promise.resolve(value);
  });
}

describe("readSystemMetrics", () => {
  it("reads the process cgroup rather than the mount root and converts swap to bytes", async () => {
    const readFile = files();
    await expect(
      readSystemMetrics({ platform: "linux", readFile }),
    ).resolves.toEqual({
      containerMemoryBytes: 4096,
      hostSwapBytes: 40 * 1024,
    });
    expect(readFile).not.toHaveBeenCalledWith("/sys/fs/cgroup/memory.current");
  });

  it("resolves membership relative to a mounted subtree", async () => {
    const readFile = files({
      "/proc/self/mountinfo":
        "30 20 0:25 /services /metrics rw - cgroup2 cgroup rw\n",
      "/metrics/server/memory.current": "20",
    });
    expect(
      (await readSystemMetrics({ platform: "linux", readFile }))
        .containerMemoryBytes,
    ).toBe(20);
  });

  it("resolves a namespace-root membership against a non-root mount", async () => {
    const readFile = files({
      "/proc/self/cgroup": "0::/\n",
      "/proc/self/mountinfo":
        "30 20 0:25 /services/server /metrics rw - cgroup2 cgroup rw\n",
      "/metrics/memory.current": "0",
    });
    expect(
      (await readSystemMetrics({ platform: "linux", readFile }))
        .containerMemoryBytes,
    ).toBe(0);
  });

  it("decodes mount path escapes", async () => {
    const readFile = files({
      "/proc/self/mountinfo":
        "30 20 0:25 /services /metrics\\040mount rw - cgroup2 cgroup rw\n",
      "/metrics mount/server/memory.current": "50",
    });
    expect(
      (await readSystemMetrics({ platform: "linux", readFile }))
        .containerMemoryBytes,
    ).toBe(50);
  });

  it("does not read Linux files on unsupported platforms", async () => {
    const readFile = files();
    await expect(
      readSystemMetrics({ platform: "darwin", readFile }),
    ).resolves.toEqual({});
    expect(readFile).not.toHaveBeenCalled();
  });

  it.each([
    { "/proc/self/cgroup": "2:memory:/legacy\n" },
    { "/proc/self/mountinfo": "" },
    {
      "/proc/self/cgroup": "0::/elsewhere\n",
      "/proc/self/mountinfo":
        "30 20 0:25 /services /metrics rw - cgroup2 cgroup rw",
    },
    { "/proc/self/cgroup": "0::/../server\n" },
    { "/sys/fs/cgroup/services/server/memory.current": "-1" },
    { "/sys/fs/cgroup/services/server/memory.current": "NaN" },
    { "/sys/fs/cgroup/services/server/memory.current": "9007199254740992" },
  ])(
    "leaves invalid or unavailable cgroup data absent: %j",
    async (overrides) => {
      const result = await readSystemMetrics({
        platform: "linux",
        readFile: files(overrides),
      });
      expect(result).toEqual({ hostSwapBytes: 40 * 1024 });
    },
  );

  it("leaves inaccessible sources absent rather than inventing zero", async () => {
    const readFile = vi.fn().mockRejectedValue(new Error("Unavailable"));
    await expect(
      readSystemMetrics({ platform: "linux", readFile }),
    ).resolves.toEqual({});
  });

  it.each([
    "SwapTotal: 10 kB\n",
    "SwapTotal: 10 kB\nSwapFree: 11 kB\n",
    "SwapTotal: -10 kB\nSwapFree: 1 kB\n",
    "SwapTotal: 9007199254740992 kB\nSwapFree: 1 kB\n",
  ])("leaves invalid swap data absent", async (meminfo) => {
    const result = await readSystemMetrics({
      platform: "linux",
      readFile: files({ "/proc/meminfo": meminfo }),
    });
    expect(result).toEqual({ containerMemoryBytes: 4096 });
  });

  it("preserves measured zero swap", async () => {
    const result = await readSystemMetrics({
      platform: "linux",
      readFile: files({ "/proc/meminfo": "SwapTotal: 0 kB\nSwapFree: 0 kB\n" }),
    });
    expect(result.hostSwapBytes).toBe(0);
  });
});
