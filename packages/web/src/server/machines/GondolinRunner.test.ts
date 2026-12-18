// @vitest-environment node
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { localDaemon } from "@earendil-works/pi-env";
import { ok } from "neverthrow";
import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  GondolinRunner,
  type Leftovers,
} from "@/server/machines/GondolinRunner";
import {
  machinePaths,
  type MachinePaths,
  ownerPaths,
} from "@/server/machines/paths";
import { FakeDriver } from "@/server/machines/testFakeDriver";

const context = BACKGROUND_CONTEXT;

async function run(env: ExecutionEnv, command: string) {
  let output = "";
  const result = await env.exec(
    command,
    { onOutput: (text) => (output += text) },
    context,
  );
  if (!result.ok) throw result.error;
  return output.trim();
}

describe("GondolinRunner", () => {
  let dataDir: string;
  let paths: MachinePaths;
  let driver: FakeDriver;
  let leftovers: Leftovers;
  let runner: GondolinRunner;

  beforeEach(async () => {
    dataDir = await realpath(await mkdtemp(join(tmpdir(), "runner-")));
    paths = machinePaths(dataDir);
    const image = join(paths.images, "image-a");
    await mkdir(image, { recursive: true });
    await writeFile(join(image, "manifest.json"), "{}");
    await writeFile(paths.currentImageFile, "image-a\n");
    await writeFile(join(dataDir, "daemon"), "daemon-binary");
    driver = new FakeDriver();
    leftovers = {
      claim: vi.fn(() => undefined),
      release: vi.fn(),
      stopVms: vi.fn(() => []),
      removeFiles: vi.fn(() => []),
      onExit: vi.fn(),
    };
    runner = new GondolinRunner({
      logger: pino({ level: "silent" }),
      paths,
      driver,
      accelerator: () => ({ available: true, accel: "kvm" }),
      daemonFile: join(dataDir, "daemon"),
      daemonCommand: () => [localDaemon()],
      leftovers,
      workspace: (owner) =>
        Promise.resolve(owner === "disk-agent" ? "disk" : "host"),
      settings: () =>
        ok({
          memory: "2G",
          cpus: 2,
          diskSize: "16G",
          workDiskSize: "32G",
          idleStopMinutes: 5,
          allowSoftwareEmulation: false,
          mounts: [],
          services: {},
        }),
    });
  });

  afterEach(async () => {
    await runner.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("gives each owner its own machine and work folder", async () => {
    const first = runner.env("agent-1", dataDir);
    const again = runner.env("agent-1", dataDir);
    const second = runner.env("agent-2", dataDir);
    expect(driver.boots).toHaveLength(0);

    await run(first, "true");
    await run(again, "true");
    await run(second, "true");

    expect(first.id).toBe("machine:agent-1");
    expect(second.id).toBe("machine:agent-2");
    expect(driver.boots.map((boot) => boot.settings.mounts["/work"])).toEqual([
      { hostPath: join(paths.owners, "agent-1", "work"), readOnly: false },
      { hostPath: join(paths.owners, "agent-2", "work"), readOnly: false },
    ]);
  });

  it("cleans up after an earlier crash once, before the first boot", async () => {
    await run(runner.env("agent-1", dataDir), "true");
    await run(runner.env("agent-2", dataDir), "true");

    expect(leftovers.stopVms).toHaveBeenCalledTimes(1);
    expect(leftovers.removeFiles).toHaveBeenCalledTimes(1);
    expect(leftovers.onExit).toHaveBeenCalledTimes(1);
  });

  it("stops one owner's machine and starts it again on the next call", async () => {
    await run(runner.env("agent-1", dataDir), "true");
    await run(runner.env("agent-2", dataDir), "true");

    await runner.stop("agent-1");
    await run(runner.env("agent-1", dataDir), "true");

    expect(driver.vms.map((vm) => vm.checkpoints)).toEqual([1, 0, 0]);
    expect(driver.boots).toHaveLength(3);
  });

  it("resets a machine's disk and keeps /work unless asked", async () => {
    const files = ownerPaths(paths, "agent-1");
    await run(runner.env("agent-1", dataDir), "true");
    await runner.stop("agent-1");
    await writeFile(join(files.work, "kept"), "x");
    await writeFile(files.orphanedRootDisk, "old");
    expect(existsSync(files.rootDisk)).toBe(true);

    expect(await runner.reset("agent-1", { deleteWork: false })).toBe("reset");
    expect(existsSync(files.rootDisk)).toBe(false);
    expect(existsSync(files.orphanedRootDisk)).toBe(false);
    expect(existsSync(join(files.work, "kept"))).toBe(true);

    await run(runner.env("agent-1", dataDir), "true");
    expect(driver.boots.at(-1)?.source.kind).toBe("image");

    expect(await runner.reset("agent-1", { deleteWork: true })).toBe("reset");
    expect(existsSync(files.work)).toBe(false);
    expect(existsSync(files.rootDisk)).toBe(false);
  });

  it("keeps a work disk on a root reset and deletes it with /work", async () => {
    const files = ownerPaths(paths, "disk-agent");
    await run(runner.env("disk-agent", dataDir), "true");
    expect(driver.boots[0]?.settings.workDisk?.path).toBe(files.newWorkDisk);
    expect(driver.boots[0]?.settings.mounts).not.toHaveProperty("/work");
    await runner.stop("disk-agent");
    expect(existsSync(files.workDisk)).toBe(true);
    expect(existsSync(files.work)).toBe(false);

    expect(await runner.reset("disk-agent", { deleteWork: false })).toBe(
      "reset",
    );
    expect(existsSync(files.rootDisk)).toBe(false);
    expect(existsSync(files.workDisk)).toBe(true);

    await run(runner.env("disk-agent", dataDir), "true");
    expect(driver.boots[1]?.settings.workDisk?.path).toBe(files.workDisk);

    expect(await runner.reset("disk-agent", { deleteWork: true })).toBe(
      "reset",
    );
    expect(existsSync(files.workDisk)).toBe(false);
    expect(existsSync(files.rootDisk)).toBe(false);
  });

  it("refuses to reset a machine while a call runs", async () => {
    const env = runner.env("agent-1", dataDir);
    const running = run(env, "sleep 0.5");
    await expect.poll(() => runner.status("agent-1").state).toBe("on");

    expect(await runner.reset("agent-1", { deleteWork: true })).toBe("busy");
    await running;
    expect(existsSync(ownerPaths(paths, "agent-1").work)).toBe(true);
  });

  it("refuses calls and a second reset while a reset saves the machine", async () => {
    await run(runner.env("agent-1", dataDir), "true");
    let release = () => {};
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("no VM");
    vm.checkpointGate = new Promise((resolve) => {
      release = resolve;
    });

    const resetting = runner.reset("agent-1", { deleteWork: false });
    await expect.poll(() => vm.checkpoints).toBe(1);
    expect(await runner.reset("agent-1", { deleteWork: true })).toBe("busy");
    await expect(run(runner.env("agent-1", dataDir), "true")).rejects.toThrow(
      "it is being reset",
    );
    release();

    expect(await resetting).toBe("reset");
    expect(existsSync(ownerPaths(paths, "agent-1").rootDisk)).toBe(false);
    await run(runner.env("agent-1", dataDir), "true");
    expect(driver.boots).toHaveLength(2);
  });

  it("refuses to reset a machine that is starting", async () => {
    let release = () => {};
    driver.gate = new Promise((resolve) => {
      release = resolve;
    });
    const running = run(runner.env("agent-1", dataDir), "true");
    await expect.poll(() => driver.boots.length).toBe(1);

    expect(await runner.reset("agent-1", { deleteWork: false })).toBe("busy");
    release();
    await running;
  });

  it("saves every machine on close", async () => {
    await run(runner.env("agent-1", dataDir), "true");
    await run(runner.env("agent-2", dataDir), "true");

    await Promise.all([runner.close(), runner.close()]);

    expect(driver.vms.map((vm) => vm.checkpoints)).toEqual([1, 1]);
    const result = await runner
      .env("agent-1", dataDir)
      .exec("true", undefined, context);
    expect(result.ok ? "" : result.error.message).toContain("shutting down");
    const fresh = await runner
      .env("agent-3", dataDir)
      .exec("true", undefined, context);
    expect(fresh.ok ? "" : fresh.error.message).toContain("shutting down");
    expect(driver.boots).toHaveLength(2);
  });

  it("refuses to boot while another process uses the data folder", async () => {
    vi.mocked(leftovers.claim).mockReturnValueOnce(4242);

    const refused = await runner
      .env("agent-1", dataDir)
      .exec("true", undefined, context);
    await run(runner.env("agent-1", dataDir), "true");

    expect(refused.ok ? "" : refused.error.message).toContain(
      "another server process (4242)",
    );
    expect(driver.boots).toHaveLength(1);
    expect(leftovers.stopVms).toHaveBeenCalledTimes(1);
  });

  it("reports machine state and sampled use per owner", async () => {
    expect(runner.status("agent-1")).toEqual({ state: "off" });
    await run(runner.env("agent-1", dataDir), "true");
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("no VM");
    expect(runner.status("agent-1")).toEqual({ state: "on" });

    vm.stdout = "MemTotal: 2048 kB\nMemAvailable: 512 kB\ncpu  10 0 0 90 0\n";
    await runner.sampleAll();
    expect(runner.status("agent-1")).toEqual({
      state: "on",
      sampledAt: runner.status("agent-1").sampledAt,
      memoryUsedBytes: 1536 * 1024,
      memoryTotalBytes: 2048 * 1024,
    });

    expect(typeof runner.status("agent-1").sampledAt).toBe("number");
    vm.stdout = "MemTotal: 2048 kB\nMemAvailable: 512 kB\ncpu  60 0 0 140 0\n";
    await runner.sampleAll();
    expect(runner.status("agent-1").cpuPercent).toBe(50);

    await runner.stop("agent-1");
    expect(runner.status("agent-1")).toEqual({ state: "off" });
  });

  it("keeps sampling other machines while one does not answer", async () => {
    await run(runner.env("agent-1", dataDir), "true");
    await run(runner.env("agent-2", dataDir), "true");
    const [stuck, healthy] = driver.vms;
    if (stuck === undefined || healthy === undefined) throw new Error("no VM");
    healthy.stdout =
      "MemTotal: 2048 kB\nMemAvailable: 1024 kB\ncpu  1 0 0 9 0\n";
    vi.spyOn(stuck, "exec").mockReturnValue(new Promise(() => {}));

    void runner.sampleAll();
    await vi.waitFor(() => {
      expect(runner.status("agent-2").memoryUsedBytes).toBe(1024 * 1024);
    });
    healthy.stdout =
      "MemTotal: 2048 kB\nMemAvailable: 512 kB\ncpu  1 0 0 9 0\n";
    void runner.sampleAll();
    await vi.waitFor(() => {
      expect(runner.status("agent-2").memoryUsedBytes).toBe(1536 * 1024);
    });
    expect(runner.status("agent-1")).toEqual({ state: "on" });
  });

  it("rejects an owner that is not a safe folder name", () => {
    expect(() => runner.env("../etc", dataDir)).toThrow(
      "Invalid machine owner",
    );
  });
});
