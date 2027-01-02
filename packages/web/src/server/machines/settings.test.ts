// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { readMachineSettings, sizeInBytes } from "@/server/machines/settings";

describe("readMachineSettings", () => {
  let dir: string;
  let host: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "machine-settings-"));
    host = join(dir, "host");
    await mkdir(host);
    await mkdir(join(dir, "data", "claude"), { recursive: true });
    file = join(dir, "data", "machines.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function read(settings: unknown) {
    await writeFile(file, JSON.stringify(settings));
    return readMachineSettings(file);
  }

  it("gives the defaults without a file", () => {
    expect(readMachineSettings(file)._unsafeUnwrap()).toEqual({
      memory: "2G",
      cpus: 2,
      diskSize: "16G",
      workDiskSize: "32G",
      maxRunningMachines: 6,
      maxConcurrentStarts: 1,
      minFreeMemoryToStart: "1G",
      idleStopMinutes: 5,
      allowSoftwareEmulation: false,
      mounts: [],
      services: {},
    });
  });

  it.each(["maxRunningMachines", "maxConcurrentStarts"])(
    "checks %s",
    async (key) => {
      expect((await read({ [key]: 2 }))._unsafeUnwrap()).toMatchObject({
        [key]: 2,
      });
      for (const value of [0, -1, 2.5, "4"]) {
        expect((await read({ [key]: value })).isErr()).toBe(true);
      }
    },
  );

  it("reads services", async () => {
    const settings = await read({
      services: {
        "postgres:5432": "127.0.0.1:5432",
        "cache.local:6379": "[::1]:6379",
      },
    });

    expect(settings._unsafeUnwrap().services).toEqual({
      "postgres:5432": "127.0.0.1:5432",
      "cache.local:6379": "[::1]:6379",
    });
  });

  it.each([
    ["postgres", "127.0.0.1:5432"],
    ["Postgres:5432", "127.0.0.1:5432"],
    ["10.0.0.1:5432", "127.0.0.1:5432"],
    ["postgres:0", "127.0.0.1:5432"],
    ["postgres:5432", "127.0.0.1"],
    ["postgres:5432", "127.0.0.1:65536"],
  ])("rejects the service %s -> %s", async (guest, host) => {
    const settings = await read({ services: { [guest]: host } });

    expect(settings._unsafeUnwrapErr()).toContain("is invalid");
  });

  it("reads mounts, read-write by default", async () => {
    const settings = await read({
      memory: "4G",
      mounts: [
        { hostPath: host, guestPath: "/repos/app" },
        { hostPath: host, guestPath: "/repos/docs", readOnly: true },
      ],
    });

    expect(settings._unsafeUnwrap()).toMatchObject({
      memory: "4G",
      mounts: [
        { hostPath: host, guestPath: "/repos/app", readOnly: false },
        { hostPath: host, guestPath: "/repos/docs", readOnly: true },
      ],
    });
  });

  it.each([
    "/",
    "/work",
    "/work/sub",
    "/skills",
    "/attachments",
    "/attachments/x",
    "/docs",
    "/docs/x",
    "/opt/integrations",
    "/opt/integrations/bin",
    "/etc",
    "/tmp/x",
    "/root",
    "relative",
    "/repos/../etc",
  ])("rejects the guest path %s", async (guestPath) => {
    const settings = await read({ mounts: [{ hostPath: host, guestPath }] });

    expect(settings._unsafeUnwrapErr()).toContain("is invalid");
  });

  it("rejects a host path that is not a folder", async () => {
    const settings = await read({
      mounts: [{ hostPath: join(host, "missing"), guestPath: "/repos/app" }],
    });

    expect(settings._unsafeUnwrapErr()).toContain("is not a folder");
  });

  it.each(["data", "data/claude", "."])(
    "rejects the host path %s, which overlaps the data folder",
    async (path) => {
      const settings = await read({
        mounts: [{ hostPath: join(dir, path), guestPath: "/repos/app" }],
      });

      expect(settings._unsafeUnwrapErr()).toContain("overlaps the data folder");
    },
  );

  it("rejects a guest path mounted twice", async () => {
    const settings = await read({
      mounts: [
        { hostPath: host, guestPath: "/repos/app" },
        { hostPath: host, guestPath: "/repos/app" },
      ],
    });

    expect(settings._unsafeUnwrapErr()).toContain("mounted once");
  });

  it("rejects an idle time that a timer cannot hold", async () => {
    const settings = await read({ idleStopMinutes: 100_000 });

    expect(settings._unsafeUnwrapErr()).toContain("is invalid");
  });

  it("converts sizes to bytes", () => {
    expect(sizeInBytes("512")).toBe(512);
    expect(sizeInBytes("4K")).toBe(4096);
    expect(sizeInBytes("32G")).toBe(32 * 2 ** 30);
    expect(() => sizeInBytes("1.5G")).toThrow("Invalid size");
  });

  it("rejects unknown fields and invalid JSON", async () => {
    expect((await read({ memroy: "2G" }))._unsafeUnwrapErr()).toContain(
      "is invalid",
    );
    await writeFile(file, "{");
    expect(readMachineSettings(file)._unsafeUnwrapErr()).toContain(
      "not valid JSON",
    );
  });
});
