import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
} from "node:fs";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type { HttpHooks } from "@earendil-works/gondolin";
import type { Logger } from "pino";

import type {
  Accelerator,
  MachineBootSource,
  MachineDriver,
  MachineMount,
  MachineMounts,
  MachineVm,
  SshEndpoint,
} from "./driver.ts";
import {
  imageDirectory,
  imageExists,
  machineArch,
  readCurrentImage,
  readSpecialModes,
} from "./images.ts";
import type { MachineCapacity } from "./MachineCapacity.ts";
import {
  type MachineSample,
  parseSample,
  SAMPLE_COMMAND,
} from "./machineStats.ts";
import type { MachinePaths, OwnerPaths } from "./paths.ts";
import { AGENT_WORK_PATH, isOverlayMount, type SharedMount } from "./Runner.ts";
import {
  type MachineSettings,
  readMachineSettings,
  sizeInBytes,
} from "./settings.ts";

export const MACHINE_DAEMON_PATH = "/usr/local/lib/agent-orchestrator/pi-env";
const MACHINE_HOSTNAME = "machine";
const CLOSE_TIMEOUT_MS = 30_000;
const SAMPLE_BACKOFF_INTERVALS = 6;
const SYNC_INTERVAL_MS = 30_000;
const TRIM_DELAY_MS = 40_000;
const GUEST_COMMAND_TIMEOUT_MS = 30_000;
const INIT_MODULE_SYSCALL = { arm64: 105, x64: 175 } as const;

export function loadBalloonScript(arch: keyof typeof INIT_MODULE_SYSCALL) {
  const load = `local $/; my $m = <STDIN>; my $p = ""; syscall(${String(INIT_MODULE_SYSCALL[arch])}, $m, length($m), $p) == 0 or die "init_module: $!\\n"`;
  return `if [ ! -d /sys/module/virtio_balloon ]; then gzip -dc "/usr/lib/modules/$(uname -r)/kernel/drivers/virtio/virtio_balloon.ko.gz" | perl -e '${load}'; fi`;
}

export const SYNC_COMMAND = ["/bin/sh", "-c", "sync"];
export const TRIM_COMMAND = [
  "/bin/sh",
  "-c",
  "sync && echo 1 > /proc/sys/vm/drop_caches",
];
const LONGEST_SOCKET_NAME = "gondolin-virtio-ingress-00000000.sock";
const MAX_SOCKET_PATH_BYTES = 107;
export const WORK_DISK_SERIAL = "agent-work";

type WorkDisk = { path: string; format: boolean };

export class MachineUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(`The machine is unavailable: ${message}`, options);
    this.name = "MachineUnavailableError";
  }
}

export type MachineDeps = {
  owner: string;
  driver: MachineDriver;
  paths: MachinePaths;
  ownerPaths: OwnerPaths;
  logger: Logger;
  accelerator: () => Accelerator;
  daemonFile: string;
  settings?: () => ReturnType<typeof readMachineSettings>;
  sharedMounts?: () => ReadonlyMap<string, SharedMount>;
  beforeBoot?: () => void | Promise<void>;
  capacity?: MachineCapacity;
  httpHooks?: () => HttpHooks;
  closeTimeoutMs?: number;
  platform?: NodeJS.Platform;
};

type Running = {
  vm: MachineVm;
  ssh: SshEndpoint;
  idleStopMs: number;
};

type State =
  | { kind: "stopped" }
  | { kind: "booting"; promise: Promise<Running> }
  | { kind: "running"; running: Running }
  | { kind: "stopping"; promise: Promise<void> }
  | { kind: "closed" };

export class Machine {
  #state: State = { kind: "stopped" };
  #active = 0;
  #readyAt = 0;
  #lastUse = 0;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #trimTimer: ReturnType<typeof setTimeout> | undefined;
  #syncTimer: ReturnType<typeof setInterval> | undefined;
  #closing: Promise<void> | undefined;
  #activityChanged: (() => void) | undefined;
  #sampling: Promise<unknown> | undefined;
  #sampleAfter = 0;
  readonly #stopListeners = new Set<() => void>();

  constructor(private readonly deps: MachineDeps) {}

  public get state(): State["kind"] {
    return this.#state.kind;
  }

  public acquire(
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<SshEndpoint> {
    return (
      this.deps.capacity?.acquire(this, signal, timeoutMs) ??
      this.ensureRunning()
    );
  }

  public get endpoint(): SshEndpoint | undefined {
    this.#forgetExitedVm();
    return this.#state.kind === "running" ? this.#state.running.ssh : undefined;
  }

  public get owner(): string {
    return this.deps.owner;
  }

  public get closing(): boolean {
    return this.#closing !== undefined;
  }

  public get idleSince(): number | undefined {
    return this.#state.kind === "running" &&
      !this.closing &&
      this.#active === 0 &&
      Date.now() - this.#readyAt >= 30_000
      ? this.#lastUse
      : undefined;
  }

  public reclaim(): void {
    if (this.idleSince !== undefined) void this.#stop();
  }

  public get busy(): boolean {
    this.#forgetExitedVm();
    return this.#active > 0 || this.#state.kind === "booting";
  }

  public async ensureRunning(settings?: MachineSettings): Promise<SshEndpoint> {
    for (;;) {
      this.#forgetExitedVm();
      const state = this.#state;
      switch (state.kind) {
        case "closed":
          throw new MachineUnavailableError("the server is shutting down");
        case "running":
          return state.running.ssh;
        case "booting":
          if (this.#closing !== undefined) {
            throw new MachineUnavailableError("the server is shutting down");
          }
          return (await state.promise).ssh;
        case "stopping":
          await state.promise;
          continue;
        case "stopped": {
          if (this.#closing !== undefined) {
            throw new MachineUnavailableError("the server is shutting down");
          }
          const promise = this.#boot(settings);
          this.#state = { kind: "booting", promise };
          promise.then(
            (running) => {
              if (this.#state.kind === "booting") {
                this.#state = { kind: "running", running };
                this.#readyAt = Date.now();
                this.#lastUse = this.#readyAt;
                this.#startSync();
                this.#scheduleIdleStop();
              }
            },
            () => {
              if (this.#state.kind === "booting") {
                this.#state = { kind: "stopped" };
              }
            },
          );
          return (await promise).ssh;
        }
      }
    }
  }

  public async sample(timeoutMs: number): Promise<MachineSample | undefined> {
    this.#forgetExitedVm();
    const state = this.#state;
    if (
      state.kind !== "running" ||
      this.#closing !== undefined ||
      this.#sampling !== undefined ||
      Date.now() < this.#sampleAfter
    ) {
      return undefined;
    }
    const controller = new AbortController();
    const exec = state.running.vm
      .exec(SAMPLE_COMMAND, { signal: controller.signal })
      .catch(() => undefined);
    const sampling = exec.finally(() => {
      if (this.#sampling === sampling) this.#sampling = undefined;
    });
    this.#sampling = sampling;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        exec,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => {
            this.#sampleAfter =
              Date.now() + SAMPLE_BACKOFF_INTERVALS * timeoutMs;
            controller.abort();
            resolve(undefined);
          }, timeoutMs);
        }),
      ]);
      if (result === undefined || result.exitCode !== 0) return undefined;
      if (this.#state !== state) return undefined;
      return parseSample(result.stdout);
    } finally {
      clearTimeout(timer);
    }
  }

  public onStop(listener: () => void): () => void {
    this.#stopListeners.add(listener);
    return () => this.#stopListeners.delete(listener);
  }

  public hold(): () => void {
    this.#forgetExitedVm();
    this.#active++;
    this.#cancelIdleStop();
    this.#cancelTrim();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#active--;
      this.#lastUse = Date.now();
      this.#activityChanged?.();
      this.#scheduleIdleStop();
      this.#scheduleTrim();
    };
  }

  public close(): Promise<void> {
    this.#closing ??= this.#close();
    this.deps.capacity?.cancel(this);
    return this.#closing;
  }

  async #close() {
    this.#cancelIdleStop();
    this.#cancelTrim();
    this.#stopSync();
    await this.#waitForIdle(this.deps.closeTimeoutMs ?? CLOSE_TIMEOUT_MS);
    for (;;) {
      const state = this.#state;
      if (state.kind === "booting") {
        await state.promise.catch(() => undefined);
      } else if (state.kind === "stopping") {
        await state.promise;
      } else if (state.kind === "running") {
        await this.#stop();
      } else {
        break;
      }
    }
    this.#state = { kind: "closed" };
  }

  async #waitForIdle(timeoutMs: number) {
    if (this.#active === 0) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.deps.logger.warn(
          { owner: this.deps.owner, active: this.#active },
          "Saving a machine with calls still running",
        );
        finish();
      }, timeoutMs);
      const finish = () => {
        clearTimeout(timer);
        this.#activityChanged = undefined;
        resolve();
      };
      this.#activityChanged = () => {
        if (this.#active === 0) finish();
      };
    });
  }

  #scheduleIdleStop() {
    this.#cancelIdleStop();
    const state = this.#state;
    if (
      this.#active > 0 ||
      state.kind !== "running" ||
      this.#closing !== undefined
    ) {
      return;
    }
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      if (this.#active === 0 && this.#state.kind === "running") {
        void this.#stop();
      }
    }, state.running.idleStopMs);
  }

  #cancelIdleStop() {
    if (this.#idleTimer !== undefined) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = undefined;
    }
  }

  #scheduleTrim() {
    this.#cancelTrim();
    const state = this.#state;
    if (
      this.#active > 0 ||
      state.kind !== "running" ||
      this.#closing !== undefined
    ) {
      return;
    }
    this.#trimTimer = setTimeout(() => {
      this.#trimTimer = undefined;
      if (this.#active === 0) {
        void this.#runInGuest(
          state,
          TRIM_COMMAND,
          AbortSignal.timeout(GUEST_COMMAND_TIMEOUT_MS),
        );
      }
    }, TRIM_DELAY_MS);
  }

  #startSync() {
    this.#stopSync();
    const state = this.#state;
    if (state.kind !== "running") return;
    let syncing = false;
    this.#syncTimer = setInterval(() => {
      if (syncing) return;
      const sync = this.#runInGuest(state, SYNC_COMMAND, undefined);
      if (sync === undefined) return;
      syncing = true;
      void sync.finally(() => {
        syncing = false;
      });
    }, SYNC_INTERVAL_MS);
  }

  #stopSync() {
    if (this.#syncTimer !== undefined) {
      clearInterval(this.#syncTimer);
      this.#syncTimer = undefined;
    }
  }

  #runInGuest(
    state: State,
    command: readonly string[],
    signal: AbortSignal | undefined,
  ): Promise<unknown> | undefined {
    this.#forgetExitedVm();
    if (this.#state !== state || state.kind !== "running") return undefined;
    return state.running.vm
      .exec(command, signal === undefined ? {} : { signal })
      .catch(() => undefined);
  }

  #cancelTrim() {
    if (this.#trimTimer !== undefined) {
      clearTimeout(this.#trimTimer);
      this.#trimTimer = undefined;
    }
  }

  #forgetExitedVm() {
    const state = this.#state;
    if (state.kind !== "running" || state.running.vm.isRunning()) return;
    void this.#save(state.running.vm, {
      saved: {
        level: "warn",
        message: "A machine exited unexpectedly; saved its disk",
      },
      failed:
        "A machine exited unexpectedly; changes since its last save are lost",
    });
  }

  #notifyStop() {
    for (const listener of this.#stopListeners) {
      try {
        listener();
      } catch (error) {
        this.deps.logger.warn(
          { err: error, owner: this.deps.owner },
          "A machine stop listener failed",
        );
      }
    }
  }

  #stop(): Promise<void> {
    const state = this.#state;
    if (state.kind !== "running") return Promise.resolve();
    return this.#save(state.running.vm, {
      saved: { level: "info", message: "Saved and stopped a machine" },
      failed: "Could not save a machine; changes since its last save are lost",
    });
  }

  #save(
    vm: MachineVm,
    messages: {
      saved: { level: "info" | "warn"; message: string };
      failed: string;
    },
  ): Promise<void> {
    const { owner, ownerPaths } = this.deps;
    this.#cancelIdleStop();
    this.#cancelTrim();
    this.#stopSync();
    this.#notifyStop();
    const started = Date.now();
    const stopping = vm
      .checkpoint(ownerPaths.rootDisk)
      .then(() => {
        this.deps.logger[messages.saved.level](
          {
            owner,
            durationMs: Date.now() - started,
            bytes: statSync(ownerPaths.rootDisk).size,
          },
          messages.saved.message,
        );
      })
      .catch(async (error: unknown) => {
        this.deps.logger.error({ err: error, owner }, messages.failed);
        await vm.close().catch(() => undefined);
      });
    const promise = stopping
      .then(() => this.#confirmExit(vm))
      .then(() => {
        if (
          this.#state.kind === "stopping" &&
          this.#state.promise === promise
        ) {
          this.#state = { kind: "stopped" };
          this.deps.capacity?.release(this);
        }
      });
    this.#state = { kind: "stopping", promise };
    return promise;
  }

  async #confirmExit(vm: MachineVm) {
    while (vm.isRunning()) await delay(250);
  }

  async #boot(settings?: MachineSettings): Promise<Running> {
    try {
      return await this.#start(settings);
    } catch (error) {
      if (error instanceof MachineUnavailableError) throw error;
      this.deps.logger.error(
        { err: error, owner: this.deps.owner },
        "Could not start a machine",
      );
      throw new MachineUnavailableError(
        "it failed to start. The server log has the details.",
        { cause: error },
      );
    }
  }

  async #start(snapshot?: MachineSettings): Promise<Running> {
    const { owner, ownerPaths } = this.deps;
    const settings = snapshot ?? this.readSettings();
    const accelerator = this.deps.accelerator();
    if (!accelerator.available && !settings.allowSoftwareEmulation) {
      throw new MachineUnavailableError(
        `${accelerator.reason}. Set allowSoftwareEmulation in machines.json to run it about ten times slower without hardware acceleration.`,
      );
    }
    this.#checkSocketPaths();
    await this.deps.beforeBoot?.();
    const workDisk = this.#prepareWorkDisk(sizeInBytes(settings.workDiskSize));
    const source = await this.#bootSource();
    const shared: ReadonlyMap<string, SharedMount> =
      this.deps.sharedMounts?.() ?? new Map();
    for (const mount of shared.values()) {
      if (isOverlayMount(mount)) await mount.prepare(owner);
    }
    const started = Date.now();
    const vm = await this.deps.driver.boot(source, {
      memory: settings.memory,
      cpus: settings.cpus,
      diskSize: settings.diskSize,
      accel: accelerator.available ? accelerator.accel : undefined,
      workDisk: { path: workDisk.path, binDir: ownerPaths.bin },
      mounts: guestMounts(settings, owner, shared),
      services: settings.services,
      ...(this.deps.httpHooks === undefined
        ? {}
        : { httpHooks: this.deps.httpHooks() }),
    });
    try {
      await this.#prepare(vm, source);
      await this.#mountWorkDisk(vm, workDisk);
      const ssh = await vm.enableSsh();
      this.deps.logger.info(
        { owner, source: source.kind, durationMs: Date.now() - started },
        "Started a machine",
      );
      return {
        vm,
        ssh,
        idleStopMs: settings.idleStopMinutes * 60_000,
      };
    } catch (error) {
      await vm.close().catch(() => undefined);
      await this.#confirmExit(vm);
      throw error;
    }
  }

  public readSettings() {
    const settings =
      this.deps.settings?.() ??
      readMachineSettings(this.deps.paths.settingsFile);
    if (settings.isErr()) throw new MachineUnavailableError(settings.error);
    return settings.value;
  }

  #prepareWorkDisk(bytes: number): WorkDisk {
    const { workDisk, newWorkDisk, rootDisk, orphanedRootDisk } =
      this.deps.ownerPaths;
    mkdirSync(dirname(workDisk), { recursive: true });
    if (existsSync(workDisk)) {
      if (statSync(workDisk).size < bytes) truncateSync(workDisk, bytes);
      return { path: workDisk, format: false };
    }
    if (existsSync(rootDisk) || existsSync(orphanedRootDisk)) {
      throw new MachineUnavailableError(
        `its /work disk ${workDisk} is missing. Restore the file, or reset the machine with /work to start with an empty /work.`,
      );
    }
    rmSync(newWorkDisk, { force: true });
    closeSync(openSync(newWorkDisk, "wx", 0o600));
    truncateSync(newWorkDisk, bytes);
    return { path: newWorkDisk, format: true };
  }

  async #mountWorkDisk(vm: MachineVm, disk: WorkDisk) {
    const result = await vm.exec([
      "/bin/sh",
      "-c",
      workDiskScript(disk.format),
    ]);
    if (result.exitCode !== 0) {
      throw new MachineUnavailableError(
        `its /work disk could not be mounted: ${result.stderr.trim()}`,
      );
    }
    const { workDisk } = this.deps.ownerPaths;
    if (disk.path !== workDisk) renameSync(disk.path, workDisk);
  }

  #checkSocketPaths() {
    if ((this.deps.platform ?? process.platform) === "darwin") return;
    const longest = `${this.deps.paths.temp}/${LONGEST_SOCKET_NAME}`;
    const bytes = Buffer.byteLength(longest);
    if (bytes > MAX_SOCKET_PATH_BYTES) {
      const limit =
        MAX_SOCKET_PATH_BYTES -
        (bytes - Buffer.byteLength(this.deps.paths.dataDir));
      throw new MachineUnavailableError(
        `the data folder path is too long for the VM sockets. Use a DATA_DIR of at most ${String(limit)} bytes.`,
      );
    }
  }

  async #bootSource(): Promise<MachineBootSource> {
    const { driver, owner, ownerPaths, paths } = this.deps;
    if (existsSync(ownerPaths.rootDisk)) {
      let buildId: string | undefined;
      try {
        buildId = await driver.checkpointImage(ownerPaths.rootDisk);
      } catch (error) {
        this.deps.logger.warn(
          { err: error, owner },
          "Could not read a saved machine",
        );
      }
      if (buildId !== undefined && imageExists(paths, buildId)) {
        return {
          kind: "checkpoint",
          path: ownerPaths.rootDisk,
          imageDir: imageDirectory(paths, buildId),
        };
      }
      renameSync(ownerPaths.rootDisk, ownerPaths.orphanedRootDisk);
      this.deps.logger.warn(
        { owner, buildId, movedTo: ownerPaths.orphanedRootDisk },
        "The image of a saved machine is missing; starting it fresh",
      );
    }
    const current = readCurrentImage(paths);
    if (current === undefined || !imageExists(paths, current)) {
      throw new MachineUnavailableError(
        "no machine image is built. Run `vp run machine:build` in packages/web.",
      );
    }
    return { kind: "image", imageDir: imageDirectory(paths, current) };
  }

  async #prepare(vm: MachineVm, source: MachineBootSource) {
    const modes =
      source.kind === "image" ? readSpecialModes(source.imageDir) : [];
    const script = [
      "set -eu",
      ...modes.map(
        ({ mode, path }) => `if [ -e ${path} ]; then chmod ${mode} ${path}; fi`,
      ),
      `hostname ${MACHINE_HOSTNAME}`,
      `echo ${MACHINE_HOSTNAME} > /etc/hostname`,
      `grep -q ' ${MACHINE_HOSTNAME}$' /etc/hosts || echo '127.0.1.1 ${MACHINE_HOSTNAME}' >> /etc/hosts`,
      `mkdir -p ${dirname(MACHINE_DAEMON_PATH)}`,
      "echo 1 > /proc/sys/vm/overcommit_memory",
    ].join("\n");
    await checkedExec(vm, ["/bin/sh", "-c", script]);
    const balloon = await vm.exec([
      "/bin/sh",
      "-c",
      loadBalloonScript(machineArch()),
    ]);
    if (balloon.exitCode !== 0) {
      this.deps.logger.warn(
        { owner: this.deps.owner, stderr: balloon.stderr.trim() },
        "Could not load the memory balloon driver; the machine keeps the memory it uses",
      );
    }
    await vm.writeFile(MACHINE_DAEMON_PATH, readFileSync(this.deps.daemonFile));
    await checkedExec(vm, ["chmod", "755", MACHINE_DAEMON_PATH]);
  }
}

export function workDiskScript(format: boolean): string {
  return [
    "set -eu",
    'dev=""',
    "for block in /sys/block/*; do",
    `  if [ "$(cat "$block/serial" 2>/dev/null)" = ${WORK_DISK_SERIAL} ]; then dev="/dev/\${block##*/}"; fi`,
    "done",
    'if [ -z "$dev" ]; then echo "the disk is not attached" >&2; exit 1; fi',
    ...(format
      ? [
          `mkfs.ext4 -q -F -E assume_storage_prezeroed=1 -L ${WORK_DISK_SERIAL} "$dev"`,
        ]
      : []),
    `mkdir -p ${AGENT_WORK_PATH}`,
    `mount -t ext4 -o discard "$dev" ${AGENT_WORK_PATH}`,
    ...(format ? [] : ['resize2fs "$dev" >/dev/null 2>&1 || true']),
    `if [ "$(awk '$2 == "${AGENT_WORK_PATH}" { d = $1 } END { print d }' /proc/mounts)" != "$dev" ]; then echo "${AGENT_WORK_PATH} is not on the disk" >&2; exit 1; fi`,
  ].join("\n");
}

function guestMounts(
  settings: MachineSettings,
  owner: string,
  shared: ReadonlyMap<string, SharedMount>,
): MachineMounts {
  return {
    ...Object.fromEntries(
      [...shared].map(([guestPath, mount]): [string, MachineMount] => {
        if (isOverlayMount(mount)) {
          return [
            guestPath,
            {
              layers: () => mount.layers(owner),
              onWrite: (layerId: string, path: string) => {
                mount.onWrite(owner, layerId, path);
              },
              ...(mount.rewriting === undefined
                ? {}
                : { rewriting: mount.rewriting }),
            },
          ];
        }
        return [
          guestPath,
          { hostPath: mount.hostPath, readOnly: mount.readOnly ?? false },
        ];
      }),
    ),
    ...Object.fromEntries(
      settings.mounts.map((mount) => [
        mount.guestPath,
        { hostPath: mount.hostPath, readOnly: mount.readOnly },
      ]),
    ),
  };
}

async function checkedExec(vm: MachineVm, command: readonly string[]) {
  const result = await vm.exec(command);
  if (result.exitCode !== 0) {
    throw new Error(
      `Machine setup failed (exit ${String(result.exitCode)}): ${result.stderr.trim()}`,
    );
  }
}
