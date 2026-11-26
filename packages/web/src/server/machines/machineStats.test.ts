import { describe, expect, it } from "vite-plus/test";

import { cpuPercent, parseSample } from "@/server/machines/machineStats";

const OUTPUT = [
  "MemTotal:        2014256 kB",
  "MemFree:          812340 kB",
  "MemAvailable:    1500000 kB",
  "Buffers:           20000 kB",
  "cpu  100 5 50 800 45 0 0 0 0 0",
  "cpu0 50 2 25 400 20 0 0 0 0 0",
  "intr 12345",
].join("\n");

describe("parseSample", () => {
  it("reads used memory as total minus available, and the CPU times", () => {
    expect(parseSample(OUTPUT)).toEqual({
      memoryUsedBytes: (2014256 - 1500000) * 1024,
      memoryTotalBytes: 2014256 * 1024,
      cpu: { busy: 155, total: 1000 },
    });
  });

  it("returns nothing for output it cannot read", () => {
    expect(parseSample("")).toBeUndefined();
    expect(parseSample("MemTotal: 1 kB\nMemAvailable: 1 kB")).toBeUndefined();
    expect(parseSample(`${OUTPUT}\n${"x".repeat(20_000)}`)).toBeUndefined();
  });
});

describe("cpuPercent", () => {
  it("is the busy share of the time since the previous sample", () => {
    expect(
      cpuPercent({ busy: 100, total: 1000 }, { busy: 400, total: 2000 }),
    ).toBe(30);
  });

  it("needs a previous sample and time that moved forward", () => {
    expect(cpuPercent(undefined, { busy: 1, total: 2 })).toBeUndefined();
    expect(
      cpuPercent({ busy: 5, total: 10 }, { busy: 5, total: 10 }),
    ).toBeUndefined();
  });
});
