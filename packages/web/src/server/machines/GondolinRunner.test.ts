// @vitest-environment node
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BACKGROUND_CONTEXT,
  withAbortSignal,
  withCancel,
} from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { localDaemon } from "@earendil-works/pi-env";
import { ok } from "neverthrow";
import { pino, type Logger } from "pino";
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
import { FLUSH_COMMAND } from "@/server/machines/Machine";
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
  let logger: Logger;
  let limits: { maxRunningMachines: number; maxConcurrentStarts: number };
  const freeMemory = vi.fn<() => Promise<number | undefined>>();
  const idleOwners =
    vi.fn<(owners: string[]) => Promise<ReadonlySet<string>>>();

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
      remaining: vi.fn(() => []),
      removeFiles: vi.fn(() => []),
      onExit: vi.fn(),
    };
    limits = { maxRunningMachines: 6, maxConcurrentStarts: 1 };
    freeMemory.mockReset().mockResolvedValue(undefined);
    idleOwners.mockReset().mockResolvedValue(new Set());
    logger = pino({ level: "silent" });
    runner = new GondolinRunner({
      idleOwners,
      logger,
      paths,
      driver,
      accelerator: () => ({ available: true, accel: "kvm" }),
      daemonFile: join(dataDir, "daemon"),
      daemonCommand: () => [localDaemon()],
      leftovers,
      freeMemory,
      settings: () =>
        ok({
          memory: "2G",
          cpus: 2,
          diskSize: "16G",
          workDiskSize: "32G",
          ...limits,
          minFreeMemoryToStart: "1G",
          idleStopMinutes: 5,
          allowSoftwareEmulation: false,
          mounts: [],
          services: {},
        }),
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await runner.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("coalesces owners and keeps the global start order during a burst", async () => {
    limits.maxRunningMachines = 2;
    const gate = Promise.withResolvers<undefined>();
    driver.gate = gate.promise;
    const first = run(runner.env("a", dataDir), "true");
    const second = run(runner.env("b", dataDir), "true");
    const same = run(runner.env("a", dataDir), "true");
    const last = run(runner.env("c", dataDir), "true");
    try {
      await expect.poll(() => driver.boots.length).toBe(1);
      expect(runner.status("a").state).toBe("starting");
      expect(runner.status("b").state).toBe("queued");
      expect(runner.status("c").state).toBe("queued");
    } finally {
      gate.resolve(undefined);
    }
    await Promise.all([first, same, second]);
    expect(driver.boots).toHaveLength(2);
    expect(runner.status("c").state).toBe("queued");
    await runner.stop("a");
    await last;
    expect(driver.boots.map((boot) => boot.settings.workDisk.path)).toEqual(
      ["a", "b", "c"].map((owner) => ownerPaths(paths, owner).newWorkDisk),
    );
  });

  it("keeps the owner's FIFO place when only the parent cancels and does not release during save", async () => {
    limits.maxRunningMachines = 1;
    await run(runner.env("a", dataDir), "true");
    const parent = withCancel(context);
    const marker = join(dataDir, "cancelled");
    const cancelled = runner
      .env("b", dataDir)
      .exec(`touch ${marker}`, undefined, parent.context);
    const last = run(runner.env("c", dataDir), "true");
    const helper = run(runner.env("b", dataDir), "true");
    parent.cancel();
    expect(await cancelled).toMatchObject({
      ok: false,
      error: { code: "aborted" },
    });
    const vm = driver.vms[0];
    if (!vm) throw new Error("missing VM");
    const save = Promise.withResolvers<undefined>();
    vm.checkpointGate = save.promise;
    const stop = runner.stop("a");
    try {
      await expect.poll(() => runner.status("a").state).toBe("saving");
      expect(driver.boots).toHaveLength(1);
    } finally {
      save.resolve(undefined);
    }
    await stop;
    await helper;
    expect(runner.status("c").state).toBe("queued");
    expect(existsSync(marker)).toBe(false);
    await runner.stop("b");
    await last;
  });

  it("rechecks demand and does not stop machines with working turns or calls", async () => {
    limits.maxRunningMachines = 2;
    await run(runner.env("a", dataDir), "true");
    await run(runner.env("b", dataDir), "true");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 31_000);
    const check = Promise.withResolvers<ReadonlySet<string>>();
    idleOwners.mockReturnValueOnce(check.promise);
    const request = withCancel(context);
    const call = runner
      .env("c", dataDir)
      .exec("true", undefined, request.context);
    expect(idleOwners).toHaveBeenCalledOnce();
    request.cancel();
    check.resolve(new Set(["a", "b"]));
    expect((await call).ok).toBe(false);
    expect(driver.vms.map((vm) => vm.checkpoints)).toEqual([0, 0]);
    idleOwners.mockResolvedValue(new Set(["b"]));
    const active = run(runner.env("b", dataDir), "sleep 0.2");
    const waiting = run(runner.env("c", dataDir), "true");
    expect(idleOwners).toHaveBeenLastCalledWith(["a"]);
    await active;
    expect(runner.status("a").state).toBe("on");
    expect(runner.status("b").state).toBe("on");
    await waiting;
    expect(driver.vms.map((vm) => vm.checkpoints)).toEqual([0, 1, 0]);
  });

  it("honors the warm period and reclaims only the least recently used eligible VM", async () => {
    limits.maxRunningMachines = 2;
    await run(runner.env("a", dataDir), "true");
    await run(runner.env("b", dataDir), "true");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 1000);
    await run(runner.env("a", dataDir), "true");
    idleOwners.mockResolvedValue(new Set(["a", "b"]));
    const waiting = run(runner.env("c", dataDir), "true");
    await vi.advanceTimersByTimeAsync(27_000);
    expect(idleOwners).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    vi.useRealTimers();
    await waiting;
    expect(driver.vms.map((vm) => vm.checkpoints)).toEqual([0, 1, 0]);
  });

  it("expires a wait without running it later or interrupting a busy agent", async () => {
    limits.maxRunningMachines = 1;
    await run(runner.env("a", dataDir), "true");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const queued = runner.env("b", dataDir).exec("true", undefined, context);
    await vi.advanceTimersByTimeAsync(120_000);
    const result = await queued;
    expect(result.ok ? "" : result.error.message).toContain("no machine slot");
    expect(runner.status("b").state).toBe("off");
    vi.useRealTimers();
    await runner.stop("a");
    expect(driver.boots).toHaveLength(1);
  });

  it("holds a slot for a boot whose last caller timed out", async () => {
    limits.maxRunningMachines = 1;
    const gate = Promise.withResolvers<undefined>();
    driver.gate = gate.promise;
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const marker = join(dataDir, "expired");
    const call = runner
      .env("a", dataDir)
      .exec(`touch ${marker}`, undefined, context);
    await vi.advanceTimersByTimeAsync(120_000);
    vi.useRealTimers();
    const next = run(runner.env("b", dataDir), "true");
    try {
      const result = await call;
      expect(result.ok ? "" : result.error.message).toContain("did not start");
      expect(runner.status("a").state).toBe("starting");
      expect(runner.status("b").state).toBe("queued");
    } finally {
      gate.resolve(undefined);
    }
    await runner.stop("a");
    await next;
    expect(existsSync(marker)).toBe(false);
  });

  it("returns capacity after a failed setup or crash and cancels waits on archive and shutdown", async () => {
    limits.maxRunningMachines = 1;
    driver.failSetup = true;
    await expect(run(runner.env("a", dataDir), "true")).rejects.toThrow(
      "failed to start",
    );
    driver.failSetup = false;
    expect(driver.vms[0]?.closed).toBe(1);
    await run(runner.env("b", dataDir), "true");
    const crashed = driver.vms[1];
    if (!crashed) throw new Error("missing VM");
    crashed.running = false;
    const waiting = run(runner.env("c", dataDir), "true");
    await runner.sampleAll();
    await waiting;
    const log = vi.spyOn(logger, "info");
    const archived = runner.env("d", dataDir).readTextFile("file", context);
    await runner.stop("d");
    expect((await archived).ok).toBe(false);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "d",
        outcome: "cancelled",
        occupied: 1,
        starting: 0,
        maxRunningMachines: 1,
        maxConcurrentStarts: 1,
      }),
      "Finished waiting for a machine",
    );
    const queued = runner.env("e", dataDir).exec("true", undefined, context);
    runner.stopAdmission();
    expect((await queued).ok).toBe(false);
    await run(runner.env("c", dataDir), "true");
    const refused = await runner
      .env("f", dataDir)
      .exec("true", undefined, context);
    expect(refused.ok).toBe(false);
    await runner.close();
    expect(driver.boots).toHaveLength(3);
  });

  it("waits for old VMs to exit before parallel starts", async () => {
    limits.maxConcurrentStarts = 2;
    vi.mocked(leftovers.remaining).mockReturnValue([42]);
    const first = run(runner.env("a", dataDir), "true");
    const second = run(runner.env("b", dataDir), "true");
    await expect.poll(() => leftovers.remaining).toHaveBeenCalled();
    expect(driver.boots).toHaveLength(0);
    expect(leftovers.removeFiles).not.toHaveBeenCalled();
    vi.mocked(leftovers.remaining).mockReturnValue([]);
    await Promise.all([first, second]);
    expect(leftovers.stopVms).toHaveBeenCalledOnce();
  });

  it("hands one slot back after both turns end, keeping the saved disk and work folder", async () => {
    limits.maxRunningMachines = 1;
    const a = runner.env("a", dataDir);
    await run(a, "true");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 31_000);
    const b = runner.env("b", dataDir);
    const marker = join(dataDir, "expired-command");
    const first = b.exec(`touch ${marker}`, { timeout: 2 }, context);
    await vi.advanceTimersByTimeAsync(2_000);
    const result = await first;
    expect(result.ok ? "" : result.error.message).toContain(
      "no machine slot became available within 2 seconds",
    );
    expect(runner.status("a").state).toBe("on");
    idleOwners.mockResolvedValue(new Set(["a"]));
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 35_000);
    await run(b, "true");
    expect(existsSync(marker)).toBe(false);
    expect(runner.status("a").state).toBe("off");
    await runner.stop("b");
    await run(a, "true");
    expect(driver.boots[2]?.source.kind).toBe("checkpoint");
    expect(driver.boots[2]?.settings.workDisk.path).toBe(
      ownerPaths(paths, "a").workDisk,
    );
  });

  it("does not admit the next boot until failed setup cleanup confirms exit", async () => {
    limits.maxRunningMachines = 1;
    driver.failSetup = true;
    const boot = driver.boot.bind(driver);
    vi.spyOn(driver, "boot").mockImplementationOnce(
      async (source, settings) => {
        const vm = await boot(source, settings);
        vm.ignoresKill = true;
        return vm;
      },
    );
    const first = runner.env("a", dataDir).exec("true", undefined, context);
    await expect.poll(() => driver.vms[0]?.kills).toEqual(["SIGTERM"]);
    driver.failSetup = false;
    const waiting = run(runner.env("b", dataDir), "true");
    const vm = driver.vms[0];
    if (!vm) throw new Error("missing VM");
    try {
      expect(runner.status("b").state).toBe("queued");
      expect(driver.boots).toHaveLength(1);
    } finally {
      vm.running = false;
    }
    expect((await first).ok).toBe(false);
    await waiting;
  });

  it("gives each owner its own machine and work disk", async () => {
    const first = runner.env("agent-1", dataDir);
    const again = runner.env("agent-1", dataDir);
    const second = runner.env("agent-2", dataDir);
    expect(driver.boots).toHaveLength(0);

    await run(first, "true");
    await run(again, "true");
    await run(second, "true");

    expect(first.id).toBe("machine:agent-1");
    expect(second.id).toBe("machine:agent-2");
    expect(driver.boots.map((boot) => boot.settings.workDisk.path)).toEqual([
      ownerPaths(paths, "agent-1").newWorkDisk,
      ownerPaths(paths, "agent-2").newWorkDisk,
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
    await writeFile(files.workDisk, "kept");
    await writeFile(files.orphanedRootDisk, "old");
    expect(existsSync(files.rootDisk)).toBe(true);

    expect(await runner.reset("agent-1", { deleteWork: false })).toBe("reset");
    expect(existsSync(files.rootDisk)).toBe(false);
    expect(existsSync(files.orphanedRootDisk)).toBe(false);
    expect((await readFile(files.workDisk, "utf8")).startsWith("kept")).toBe(
      true,
    );

    await run(runner.env("agent-1", dataDir), "true");
    expect(driver.boots.at(-1)?.source.kind).toBe("image");
    expect(driver.boots.at(-1)?.settings.workDisk.path).toBe(files.workDisk);

    expect(await runner.reset("agent-1", { deleteWork: true })).toBe("reset");
    expect(existsSync(files.workDisk)).toBe(false);
    expect(existsSync(files.rootDisk)).toBe(false);
  });

  it("refuses to reset a machine while a call runs", async () => {
    const env = runner.env("agent-1", dataDir);
    const running = run(env, "sleep 0.5");
    await expect.poll(() => runner.status("agent-1").state).toBe("on");

    expect(await runner.reset("agent-1", { deleteWork: true })).toBe("busy");
    await running;
    expect(existsSync(ownerPaths(paths, "agent-1").workDisk)).toBe(true);
  });

  it("refuses calls and a second reset while a reset stops the machine", async () => {
    await run(runner.env("agent-1", dataDir), "true");
    let release = () => {};
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("no VM");
    const flush = vi.spyOn(vm, "exec").mockReturnValue(
      new Promise((resolve) => {
        release = () => {
          resolve({ exitCode: 0, stdout: "", stderr: "" });
        };
      }),
    );

    const resetting = runner.reset("agent-1", { deleteWork: false });
    await expect
      .poll(() => flush)
      .toHaveBeenCalledWith(FLUSH_COMMAND, expect.anything());
    expect(await runner.reset("agent-1", { deleteWork: true })).toBe("busy");
    await expect(run(runner.env("agent-1", dataDir), "true")).rejects.toThrow(
      "it is being reset",
    );
    release();

    expect(await resetting).toBe("reset");
    expect(vm.checkpoints).toBe(0);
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

  it("saves the other machines on close while one hangs and one does not exit", async () => {
    for (const owner of ["a", "b", "c"])
      await run(runner.env(owner, dataDir), "true");
    const [hung, immortal, healthy] = driver.vms;
    if (!hung || !immortal || !healthy) throw new Error("no VM");
    hung.hangCommand = FLUSH_COMMAND.join(" ");
    immortal.ignoresKill = true;
    const logged = vi.spyOn(logger, "error");
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
      ],
    });
    const closed = runner.close();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(healthy.checkpoints).toBe(1);
    await vi.advanceTimersByTimeAsync(65_000);
    await closed;
    expect(hung.checkpoints).toBe(1);
    expect(immortal.checkpoints).toBe(0);
    expect(logged).toHaveBeenCalledWith(
      { owner: "b", result: "stuck" },
      "The machine was not saved before the shutdown",
    );
  });

  it("waits for free memory and stops an idle machine to get it", async () => {
    await run(runner.env("a", dataDir), "true");
    freeMemory.mockImplementation(() =>
      Promise.resolve(runner.status("a").state === "on" ? 1 : 2 * 1024 ** 3),
    );
    const waiting = run(runner.env("b", dataDir), "true");
    await expect.poll(() => freeMemory).toHaveBeenCalled();
    expect(runner.status("b").state).toBe("queued");
    idleOwners.mockResolvedValue(new Set(["a"]));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 31_000);
    await waiting;
    expect(driver.vms[0]?.checkpoints).toBe(1);
  });

  it("names short memory when the wait expires, and Stop ends the wait", async () => {
    await run(runner.env("a", dataDir), "true");
    freeMemory.mockResolvedValue(1);
    const expired = await runner
      .env("b", dataDir)
      .exec("true", { timeout: 1 }, context);
    expect(expired.ok ? "" : expired.error.message).toContain(
      "memory is short",
    );
    const controller = new AbortController();
    const stopped = runner
      .env("b", dataDir)
      .exec("true", undefined, withAbortSignal(controller.signal, context));
    await expect.poll(() => runner.status("b").state).toBe("queued");
    controller.abort();
    const result = await stopped;
    expect(result.ok ? "" : result.error.code).toBe("aborted");
    expect(driver.boots).toHaveLength(1);
  });

  it("starts without free memory when no other machine runs", async () => {
    freeMemory.mockResolvedValue(1);
    await run(runner.env("a", dataDir), "true");
    expect(driver.boots).toHaveLength(1);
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
    const hang = vi.spyOn(stuck, "exec").mockReturnValue(new Promise(() => {}));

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
    hang.mockRestore();
  });

  it("rejects an owner that is not a safe folder name", () => {
    expect(() => runner.env("../etc", dataDir)).toThrow(
      "Invalid machine owner",
    );
  });
});
