// @vitest-environment node
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { err, ok } from "neverthrow";
import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { Accelerator } from "@/server/machines/driver";
import { machineArch } from "@/server/machines/images";
import {
  loadBalloonScript,
  Machine,
  MACHINE_DAEMON_PATH,
  type MachineDeps,
  SYNC_COMMAND,
  TRIM_COMMAND,
  workDiskScript,
} from "@/server/machines/Machine";
import { MachineUnavailableError } from "@/server/machines/machineErrors";
import { SAMPLE_COMMAND } from "@/server/machines/machineStats";
import {
  type MachinePaths,
  machinePaths,
  type OwnerPaths,
  ownerPaths,
} from "@/server/machines/paths";
import type { MachineSettings } from "@/server/machines/settings";
import { FakeDriver } from "@/server/machines/testFakeDriver";

const DEFAULT_SETTINGS: MachineSettings = {
  memory: "2G",
  cpus: 2,
  diskSize: "16G",
  workDiskSize: "32G",
  maxRunningMachines: 6,
  maxConcurrentStarts: 1,
  minFreeMemoryToStart: "1G",
  idleStopMinutes: 1,
  allowSoftwareEmulation: false,
  mounts: [],
  services: {},
};

describe("Machine", () => {
  let dataDir: string;
  let paths: MachinePaths;
  let owner: OwnerPaths;
  let driver: FakeDriver;
  let accelerator: Accelerator;
  let settings: MachineSettings;
  let invalidSettings: string | undefined;
  const created: Machine[] = [];

  async function addImage(buildId: string, current = true) {
    const dir = join(paths.images, buildId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "manifest.json"), "{}");
    await writeFile(
      join(dir, "special-modes.txt"),
      "4755 /usr/bin/su\n2755 /usr/bin/chage\n",
    );
    if (current) await writeFile(paths.currentImageFile, `${buildId}\n`);
  }

  function createMachine(
    options: {
      closeTimeoutMs?: number;
      platform?: NodeJS.Platform;
      paths?: MachinePaths;
      beforeBoot?: () => void;
      owner?: string;
      sharedMounts?: MachineDeps["sharedMounts"];
      httpHooks?: MachineDeps["httpHooks"];
    } = {},
  ) {
    const machine = new Machine({
      owner: options.owner ?? "agent-1",
      driver,
      paths: options.paths ?? paths,
      ownerPaths:
        options.owner === undefined
          ? owner
          : ownerPaths(options.paths ?? paths, options.owner),
      logger: pino({ level: "silent" }),
      accelerator: () => accelerator,
      daemonFile: join(dataDir, "daemon"),
      settings: () =>
        invalidSettings === undefined ? ok(settings) : err(invalidSettings),
      ...(options.sharedMounts === undefined
        ? {}
        : { sharedMounts: options.sharedMounts }),
      ...(options.beforeBoot === undefined
        ? {}
        : { beforeBoot: options.beforeBoot }),
      ...(options.httpHooks === undefined
        ? {}
        : { httpHooks: options.httpHooks }),
      ...(options.closeTimeoutMs === undefined
        ? {}
        : { closeTimeoutMs: options.closeTimeoutMs }),
      ...(options.platform === undefined ? {} : { platform: options.platform }),
    });
    created.push(machine);
    return machine;
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "machine-"));
    paths = machinePaths(dataDir);
    owner = ownerPaths(paths, "agent-1");
    await writeFile(join(dataDir, "daemon"), "daemon-binary");
    driver = new FakeDriver();
    accelerator = { available: true, accel: "kvm" };
    settings = DEFAULT_SETTINGS;
    invalidSettings = undefined;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(created.splice(0).map((machine) => machine.close()));
    await rm(dataDir, { recursive: true, force: true });
  });

  it("is unavailable until an image is built", async () => {
    const machine = createMachine();

    await expect(machine.ensureRunning()).rejects.toThrow(
      MachineUnavailableError,
    );
    await expect(machine.ensureRunning()).rejects.toThrow("machine:build");
    expect(driver.boots).toHaveLength(0);
  });

  it("is unavailable with invalid settings", async () => {
    await addImage("image-a");
    invalidSettings = "machines.json is invalid: bad mount";

    await expect(createMachine().ensureRunning()).rejects.toThrow(
      "The machine is unavailable: machines.json is invalid: bad mount",
    );
    expect(driver.boots).toHaveLength(0);
  });

  it("is unavailable without hardware acceleration unless allowed", async () => {
    await addImage("image-a");
    accelerator = { available: false, reason: "/dev/kvm is missing" };

    await expect(createMachine().ensureRunning()).rejects.toThrow(
      "/dev/kvm is missing",
    );

    settings = { ...settings, allowSoftwareEmulation: true };
    await createMachine().ensureRunning();
    expect(driver.boots[0]?.settings.accel).toBeUndefined();
  });

  it("is unavailable on Linux when the socket paths would be too long", async () => {
    await addImage("image-a");
    const longPaths = machinePaths(`/${"d".repeat(60)}`);

    await expect(
      createMachine({
        platform: "linux",
        paths: { ...paths, dataDir: longPaths.dataDir, temp: longPaths.temp },
      }).ensureRunning(),
    ).rejects.toThrow("Use a DATA_DIR of at most 56 bytes");
    expect(driver.boots).toHaveLength(0);
  });

  it("prepares an overlay mount for the owner before boot and binds it to the owner", async () => {
    await addImage("image-a");
    const events: string[] = [];
    const machine = createMachine({
      sharedMounts: () =>
        new Map([
          [
            "/skills",
            {
              prepare: (owner: string) => {
                events.push(
                  `prepare ${owner} after ${String(driver.boots.length)} boots`,
                );
                return Promise.resolve();
              },
              layers: (owner: string) => [
                {
                  id: owner,
                  hostPath: `/data/skills/${owner}`,
                  writable: true,
                },
              ],
              onWrite: (owner: string, layerId: string, path: string) => {
                events.push(`write ${owner} ${layerId} ${path}`);
              },
            },
          ],
        ]),
    });

    await machine.ensureRunning();

    const mount = driver.boots[0]?.settings.mounts["/skills"];
    if (mount === undefined || !("layers" in mount))
      throw new Error("no overlay");
    expect(mount.layers()).toEqual([
      { id: "agent-1", hostPath: "/data/skills/agent-1", writable: true },
    ]);
    mount.onWrite("scope-1", "/deploy/SKILL.md");
    expect(events).toEqual([
      "prepare agent-1 after 0 boots",
      "write agent-1 scope-1 /deploy/SKILL.md",
    ]);
  });

  it("mounts a read-only shared mount without a write hook", async () => {
    await addImage("image-a");
    const machine = createMachine({
      sharedMounts: () =>
        new Map([
          ["/attachments", { hostPath: "/data/attachments", readOnly: true }],
        ]),
    });

    await machine.ensureRunning();

    const mount = driver.boots[0]?.settings.mounts["/attachments"];
    expect(mount).toEqual({ hostPath: "/data/attachments", readOnly: true });
  });

  it("boots once for concurrent callers and prepares the machine", async () => {
    await addImage("image-a");
    settings = {
      ...settings,
      mounts: [
        { hostPath: "/src/app", guestPath: "/repos/app", readOnly: true },
      ],
      services: { "postgres:5432": "127.0.0.1:5432" },
    };
    const machine = createMachine();

    const [first, second] = await Promise.all([
      machine.ensureRunning(),
      machine.ensureRunning(),
    ]);

    expect(first).toEqual(second);
    expect(driver.boots).toHaveLength(1);
    expect(driver.boots[0]?.source).toEqual({
      kind: "image",
      imageDir: join(paths.images, "image-a"),
    });
    expect(driver.boots[0]?.settings).toEqual({
      accel: "kvm",
      memory: "2G",
      cpus: 2,
      diskSize: "16G",
      workDisk: { path: owner.newWorkDisk, binDir: owner.bin },
      mounts: {
        "/repos/app": { hostPath: "/src/app", readOnly: true },
      },
      services: { "postgres:5432": "127.0.0.1:5432" },
    });
    expect(existsSync(owner.workDisk)).toBe(true);
    const vm = driver.vms[0];
    const setup = vm?.commands[0]?.join(" ") ?? "";
    expect(setup).toContain(
      "if [ -e /usr/bin/su ]; then chmod 4755 /usr/bin/su; fi",
    );
    expect(setup).toContain(
      "if [ -e /usr/bin/chage ]; then chmod 2755 /usr/bin/chage; fi",
    );
    expect(setup).toContain("hostname machine");
    expect(setup).toContain("echo 1 > /proc/sys/vm/overcommit_memory");
    expect(vm?.commands[1]).toEqual([
      "/bin/sh",
      "-c",
      loadBalloonScript(machineArch()),
    ]);
    expect(new TextDecoder().decode(vm?.files.get(MACHINE_DAEMON_PATH))).toBe(
      "daemon-binary",
    );
    expect(machine.state).toBe("running");
  });

  describe("work disk", () => {
    const mountCommand = (format: boolean) => [
      "/bin/sh",
      "-c",
      workDiskScript(format),
    ];

    it("creates, formats and mounts a sparse disk", async () => {
      await addImage("image-a");
      settings = { ...settings, workDiskSize: "1G" };
      const machine = createMachine();

      await machine.ensureRunning();

      expect(driver.boots[0]?.settings.workDisk).toEqual({
        path: owner.newWorkDisk,
        binDir: owner.bin,
      });
      expect(driver.boots[0]?.settings.mounts).not.toHaveProperty("/work");
      expect(driver.vms[0]?.commands).toContainEqual(mountCommand(true));
      expect(existsSync(owner.newWorkDisk)).toBe(false);
      const info = await stat(owner.workDisk);
      expect(info.size).toBe(2 ** 30);
      expect(info.blocks).toBe(0);
    });

    it("mounts an existing disk without formatting it and grows it to a larger size", async () => {
      await addImage("image-a");
      await mkdir(dirname(owner.workDisk), { recursive: true });
      await writeFile(owner.workDisk, "data");
      settings = { ...settings, workDiskSize: "1M" };

      await createMachine().ensureRunning();

      expect(driver.boots[0]?.settings.workDisk.path).toBe(owner.workDisk);
      expect(driver.vms[0]?.commands).toContainEqual(mountCommand(false));
      expect((await stat(owner.workDisk)).size).toBe(2 ** 20);
    });

    it("never shrinks an existing disk", async () => {
      await addImage("image-a");
      await mkdir(dirname(owner.workDisk), { recursive: true });
      await writeFile(owner.workDisk, "data");
      settings = { ...settings, workDiskSize: "1" };

      await createMachine().ensureRunning();

      expect(driver.vms[0]?.commands).toContainEqual(mountCommand(false));
      expect(await readFile(owner.workDisk, "utf8")).toBe("data");
    });

    it("refuses to start a saved machine whose disk is missing", async () => {
      await addImage("image-a");
      await mkdir(dirname(owner.rootDisk), { recursive: true });
      await writeFile(owner.rootDisk, "image-a");

      await expect(createMachine().ensureRunning()).rejects.toThrow(
        "its /work disk",
      );
      expect(driver.boots).toHaveLength(0);
      expect(existsSync(owner.workDisk)).toBe(false);
      expect(existsSync(owner.newWorkDisk)).toBe(false);
    });

    it("fails the start and keeps no disk when the disk cannot be mounted", async () => {
      await addImage("image-a");
      driver.failCommand = mountCommand(true).join(" ");
      const machine = createMachine();

      await expect(machine.ensureRunning()).rejects.toThrow(
        "its /work disk could not be mounted: broken",
      );
      expect(driver.vms[0]?.closed).toBe(1);
      expect(existsSync(owner.workDisk)).toBe(false);
      expect(machine.state).toBe("stopped");
    });

    it("finds the disk by serial and checks that /work is on it", () => {
      const script = workDiskScript(true);
      expect(script).toContain('cat "$block/serial"');
      expect(script).toContain(
        'mkfs.ext4 -q -F -E assume_storage_prezeroed=1 -L agent-work "$dev"',
      );
      expect(script).toContain('mount -t ext4 -o discard "$dev" /work');
      expect(script).toContain("/proc/mounts");
      expect(script).not.toContain("resize2fs");
      const existing = workDiskScript(false);
      expect(existing).not.toContain("mkfs");
      expect(existing).toContain('resize2fs "$dev"');
    });
  });

  it("runs beforeBoot before each boot", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const beforeBoot = vi.fn();
    const boot = vi.spyOn(driver, "boot");
    const machine = createMachine({ beforeBoot });

    await machine.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000);
    await machine.ensureRunning();

    expect(beforeBoot).toHaveBeenCalledTimes(2);
    expect(beforeBoot.mock.invocationCallOrder[0]).toBeLessThan(
      boot.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("tries again after a failed boot", async () => {
    await addImage("image-a");
    const machine = createMachine();
    driver.failBoot = new Error("qemu failed");

    await expect(machine.ensureRunning()).rejects.toThrow(
      "The machine is unavailable: it failed to start",
    );
    expect(machine.state).toBe("stopped");

    driver.failBoot = undefined;
    await machine.ensureRunning();
    expect(driver.boots).toHaveLength(2);
  });

  it("closes the VM when the setup fails", async () => {
    await addImage("image-a");
    driver.failSetup = true;

    await expect(createMachine().ensureRunning()).rejects.toThrow(
      "failed to start",
    );
    expect(driver.vms[0]?.closed).toBe(1);
  });

  it("saves and stops after the idle time, but not while held", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    const onStop = vi.fn();
    machine.onStop(onStop);
    const release = machine.hold();
    await machine.ensureRunning();

    await vi.advanceTimersByTimeAsync(120_000);
    expect(machine.state).toBe("running");

    release();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(machine.state).toBe("running");

    await vi.advanceTimersByTimeAsync(1_000);
    expect(machine.state).toBe("stopped");
    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(existsSync(owner.rootDisk)).toBe(true);
  });

  it("samples a running machine without holding it or starting it", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();

    expect(await machine.sample(1_000)).toBeUndefined();
    expect(driver.boots).toHaveLength(0);

    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("no VM");
    vm.stdout = "MemTotal: 2048 kB\nMemAvailable: 1024 kB\ncpu  1 0 1 8 0\n";
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await machine.sample(1_000)).toEqual({
      memoryUsedBytes: 1024 * 1024,
      memoryTotalBytes: 2048 * 1024,
      cpu: { busy: 2, total: 10 },
    });
    expect(vm.commands.at(-1)).toEqual(SAMPLE_COMMAND);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(machine.state).toBe("stopped");
    expect(await machine.sample(1_000)).toBeUndefined();
  });

  it("gives up on a sample that does not answer in time", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("no VM");
    const exec = vi.spyOn(vm, "exec").mockImplementation(
      (_command, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );

    const sample = machine.sample(4_000);
    await vi.advanceTimersByTimeAsync(4_000);

    expect(await sample).toBeUndefined();
    expect(exec.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(await machine.sample(4_000)).toBeUndefined();
    expect(exec).toHaveBeenCalledTimes(1);

    exec.mockRestore();
    vm.stdout = "MemTotal: 2048 kB\nMemAvailable: 1024 kB\ncpu  1 0 1 8 0\n";
    await vi.advanceTimersByTimeAsync(24_000);
    expect(await machine.sample(4_000)).toBeDefined();
  });

  it("uses the idle time from the settings", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    settings = { ...settings, idleStopMinutes: 5 };
    const machine = createMachine();
    await machine.ensureRunning();

    await vi.advanceTimersByTimeAsync(299_000);
    expect(machine.state).toBe("running");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(machine.state).toBe("stopped");
  });

  it("saves the disk and boots from it again when the VM exited on its own", async () => {
    await addImage("image-a");
    const machine = createMachine();
    const stopped = vi.fn();
    machine.onStop(stopped);
    await machine.ensureRunning();
    const first = driver.vms[0];
    if (first === undefined) throw new Error("No VM");
    first.running = false;

    machine.hold()();
    await machine.ensureRunning();

    expect(stopped).toHaveBeenCalledTimes(1);
    expect(first.checkpoints).toBe(1);
    expect(driver.boots).toHaveLength(2);
    expect(driver.boots[1]?.source).toEqual({
      kind: "checkpoint",
      path: owner.rootDisk,
      imageDir: join(paths.images, "image-a"),
    });
    expect(machine.state).toBe("running");
  });

  it("closes an exited VM whose disk cannot be saved and boots from the image", async () => {
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const first = driver.vms[0];
    if (first === undefined) throw new Error("No VM");
    first.running = false;
    first.checkpoint = () => Promise.reject(new Error("disk gone"));

    await machine.ensureRunning();

    expect(first.closed).toBe(1);
    expect(driver.boots[1]?.source.kind).toBe("image");
    expect(machine.state).toBe("running");
  });

  it("tells the agent why its VM ended, once", async () => {
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const release = machine.hold();
    const loss = machine.loss();
    driver.vms[0]?.exit(true);
    expect(await loss()).toContain("killed because memory ran out");
    release();
    await machine.ensureRunning();
    machine.loss();
    expect(await machine.takeNotice()).toBeUndefined();

    driver.vms[1]?.exit();
    await machine.ensureRunning();
    expect(await machine.takeNotice()).toBeUndefined();
    machine.loss();
    expect(await machine.takeNotice()).toContain("stopped unexpectedly");
    expect(await machine.takeNotice()).toBeUndefined();
  });

  it("keeps the last saved disk and tells the agent when a save fails", async () => {
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    await machine.stop();
    await machine.ensureRunning();
    const second = driver.vms[1];
    if (second === undefined) throw new Error("No VM");
    second.checkpoint = () => Promise.reject(new Error("disk full"));
    const release = machine.hold();
    const stopped = machine.stop();
    release();
    await stopped;
    await machine.ensureRunning();

    expect(driver.boots[2]?.source.kind).toBe("checkpoint");
    machine.loss();
    expect(await machine.takeNotice()).toContain("could not be saved");
  });

  it("kills an unresponsive VM after the flush limit and saves its disk", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("No VM");
    vm.hangCommand = SYNC_COMMAND.join(" ");
    const stopped = machine.stop();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(vm.kills).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    await stopped;
    expect(vm.kills).toEqual(["SIGTERM"]);
    expect(vm.checkpoints).toBe(1);
  });

  it("boots no new VM and saves no disk until the old VM has exited", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("No VM");
    vm.ignoresKill = true;
    const stopped = machine.stop();
    await vi.advanceTimersByTimeAsync(14_000);
    await stopped;
    expect(vm.kills).toEqual(["SIGTERM", "SIGKILL"]);
    expect(machine.state).toBe("stuck");
    await expect(machine.ensureRunning()).rejects.toThrow("has not exited");
    expect(vm.checkpoints).toBe(0);
    expect(driver.boots).toHaveLength(1);

    vm.running = false;
    await machine.ensureRunning();
    expect(vm.checkpoints).toBe(1);
    expect(driver.boots[1]?.source.kind).toBe("checkpoint");
  });

  it("names why a reset failed, and a second one succeeds", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("No VM");
    vm.hangCommand = SYNC_COMMAND.join(" ");
    vm.ignoresKill = true;
    const removeDisks = vi.fn(() => Promise.resolve());
    const reset = machine.reset(removeDisks);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await reset).toEqual({ failed: "STILL_RUNNING" });
    expect(removeDisks).not.toHaveBeenCalled();

    vm.ignoresKill = false;
    const second = machine.reset(removeDisks);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await second).toBe("reset");
    expect(removeDisks).toHaveBeenCalledOnce();
    expect(vm.checkpoints).toBe(0);
  });

  it("drops the guest's page cache 40 seconds after the last call ends", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    settings = { ...settings, idleStopMinutes: 10 };
    const machine = createMachine();
    const first = machine.hold();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("No VM");
    const trims = () =>
      vm.commands.filter(
        (command) => command.join(" ") === TRIM_COMMAND.join(" "),
      ).length;

    const second = machine.hold();
    first();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(trims()).toBe(0);

    second();
    await vi.advanceTimersByTimeAsync(39_000);
    expect(trims()).toBe(0);
    const third = machine.hold();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(trims()).toBe(0);

    third();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(trims()).toBe(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(trims()).toBe(1);
  });

  it("syncs the guest's disk every 30 seconds while running, held or not", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    settings = { ...settings, idleStopMinutes: 10 };
    const machine = createMachine();
    const release = machine.hold();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("No VM");
    const syncs = () =>
      vm.commands.filter(
        (command) => command.join(" ") === SYNC_COMMAND.join(" "),
      ).length;
    expect(syncs()).toBe(1);

    await vi.advanceTimersByTimeAsync(90_000);
    expect(syncs()).toBe(4);

    release();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(syncs()).toBe(5);

    await machine.close();
    expect(syncs()).toBe(6);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(syncs()).toBe(6);
  });

  it("skips a sync while the previous one is still running", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    settings = { ...settings, idleStopMinutes: 10 };
    const machine = createMachine();
    const release = machine.hold();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("No VM");
    vm.hangCommand = SYNC_COMMAND.join(" ");

    await vi.advanceTimersByTimeAsync(150_000);

    expect(
      vm.commands.filter(
        (command) => command.join(" ") === SYNC_COMMAND.join(" "),
      ),
    ).toHaveLength(2);

    vm.running = false;
    await machine.ensureRunning();
    const next = driver.vms[1];
    if (next === undefined) throw new Error("No second VM");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(
      next.commands.filter(
        (command) => command.join(" ") === SYNC_COMMAND.join(" "),
      ),
    ).toHaveLength(3);
    release();
  });

  it("does not run guest commands on a VM that exited", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    settings = { ...settings, idleStopMinutes: 10 };
    const machine = createMachine();
    machine.hold()();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("No VM");
    const before = vm.commands.length;
    vm.running = false;

    await vi.advanceTimersByTimeAsync(120_000);

    expect(vm.commands).toHaveLength(before);
    expect(vm.checkpoints).toBe(1);
    expect(machine.state).toBe("stopped");
  });

  it("syncs the disk twice, since one sync can leave files unreadable after a kill", () => {
    expect(SYNC_COMMAND).toEqual(["/bin/sh", "-c", "sync; sync"]);
  });

  it("fails the start when the first sync fails, and the next one can succeed", async () => {
    await addImage("image-a");
    const machine = createMachine();
    driver.failCommand = SYNC_COMMAND.join(" ");

    await expect(machine.ensureRunning()).rejects.toThrow("failed to start");
    expect(driver.vms[0]?.closed).toBe(1);
    expect(machine.state).toBe("stopped");

    driver.failCommand = undefined;
    await machine.ensureRunning();
    expect(machine.state).toBe("running");
  });

  it("starts the machine when the balloon driver cannot be loaded", async () => {
    await addImage("image-a");
    const machine = createMachine();
    driver.failCommand = `/bin/sh -c ${loadBalloonScript(machineArch())}`;

    await machine.ensureRunning();

    expect(machine.state).toBe("running");
  });

  it("resumes from the saved disk on the next use", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000);
    await addImage("image-b");

    await machine.ensureRunning();

    expect(driver.boots[1]?.source).toEqual({
      kind: "checkpoint",
      path: owner.rootDisk,
      imageDir: join(paths.images, "image-a"),
    });
    const setup = driver.vms[1]?.commands[0]?.join(" ") ?? "";
    expect(setup).not.toContain("chmod 4755");
    expect(setup).toContain("hostname machine");
    expect(setup).toContain("echo 1 > /proc/sys/vm/overcommit_memory");
  });

  it("installs the HTTP hooks at every boot, including a resume", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const hooks = { onRequest: () => undefined };
    const machine = createMachine({ httpHooks: () => hooks });
    await machine.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000);
    await machine.ensureRunning();

    expect(driver.boots[1]?.source.kind).toBe("checkpoint");
    expect(driver.boots.map((boot) => boot.settings.httpHooks)).toEqual([
      hooks,
      hooks,
    ]);
  });

  it("starts a machine without a saved disk from the newest build", async () => {
    await addImage("image-a");
    await createMachine().ensureRunning();
    await addImage("image-b");

    await createMachine({ owner: "agent-2" }).ensureRunning();

    expect(driver.boots.map((boot) => boot.source)).toEqual([
      { kind: "image", imageDir: join(paths.images, "image-a") },
      { kind: "image", imageDir: join(paths.images, "image-b") },
    ]);
  });

  it("uses the services from the settings at each boot", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    await vi.advanceTimersByTimeAsync(60_000);
    settings = {
      ...settings,
      services: { "postgres:5432": "127.0.0.1:5432" },
    };

    await machine.ensureRunning();

    expect(driver.boots[0]?.settings.services).toEqual({});
    expect(driver.boots[1]?.settings.services).toEqual({
      "postgres:5432": "127.0.0.1:5432",
    });
  });

  it("starts fresh when the image of the saved disk is missing", async () => {
    await addImage("image-b");
    await mkdir(dirname(owner.rootDisk), { recursive: true });
    await writeFile(owner.rootDisk, "image-a");
    await writeFile(owner.workDisk, "data");

    await createMachine().ensureRunning();

    expect(driver.boots[0]?.source).toEqual({
      kind: "image",
      imageDir: join(paths.images, "image-b"),
    });
    expect(existsSync(owner.rootDisk)).toBe(false);
    expect(await readFile(owner.orphanedRootDisk, "utf8")).toBe("image-a");
  });

  it("saves once on close and refuses to start afterwards", async () => {
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();

    await Promise.all([machine.close(), machine.close()]);

    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(machine.state).toBe("closed");
    await expect(machine.ensureRunning()).rejects.toThrow("shutting down");
  });

  it("waits for calls in flight before saving on close", async () => {
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const release = machine.hold();

    const closing = machine.close();
    await Promise.resolve();
    expect(driver.vms[0]?.checkpoints).toBe(0);

    release();
    await closing;
    expect(driver.vms[0]?.checkpoints).toBe(1);
  });

  it("saves on close after a timeout when a call never ends", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine({ closeTimeoutMs: 1_000 });
    await machine.ensureRunning();
    machine.hold();

    const closing = machine.close();
    await vi.advanceTimersByTimeAsync(1_000);
    await closing;

    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(machine.state).toBe("closed");
  });

  it("does not boot again once closing has started", async () => {
    vi.useFakeTimers();
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("no VM");
    let finishSave: () => void = () => undefined;
    const save = vm.checkpoint.bind(vm);
    vm.checkpoint = (path, signal) =>
      new Promise<void>((resolve) => {
        finishSave = () => {
          void save(path, signal).then(resolve);
        };
      });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(machine.state).toBe("stopping");

    const waiting = machine.ensureRunning();
    const closing = machine.close();
    finishSave();

    await expect(waiting).rejects.toThrow("shutting down");
    await closing;
    expect(driver.boots).toHaveLength(1);
    expect(machine.state).toBe("closed");
  });

  it("refuses to join a boot once closing has started", async () => {
    await addImage("image-a");
    let openGate: () => void = () => undefined;
    driver.gate = new Promise((resolve) => {
      openGate = resolve;
    });
    const machine = createMachine();
    const first = machine.ensureRunning();

    const closing = machine.close();
    await expect(machine.ensureRunning()).rejects.toThrow("shutting down");
    openGate();
    await first;
    await closing;

    expect(driver.boots).toHaveLength(1);
    expect(driver.vms[0]?.checkpoints).toBe(1);
    expect(machine.state).toBe("closed");
  });

  it("closes the VM when saving fails", async () => {
    await addImage("image-a");
    const machine = createMachine();
    await machine.ensureRunning();
    const vm = driver.vms[0];
    if (vm === undefined) throw new Error("no VM");
    vm.checkpoint = () => Promise.reject(new Error("disk full"));

    await machine.close();

    expect(vm.closed).toBe(1);
  });
});
