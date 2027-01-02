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

import type { HttpHooks } from "@earendil-works/gondolin";
import type { Logger } from "pino";

import { TIMED_OUT, within } from "../within.ts";
import type {
  Accelerator,
  MachineBootSource,
  MachineDriver,
  MachineMount,
  MachineMounts,
  MachineVm,
  SshEndpoint,
  VmExit,
} from "./driver.ts";
import {
  imageDirectory,
  imageExists,
  machineArch,
  readCurrentImage,
  readSpecialModes,
} from "./images.ts";
import type { MachineCapacity } from "./MachineCapacity.ts";
import { MachineUnavailableError, MachineWaitError } from "./machineErrors.ts";
import {
  type MachineSample,
  parseSample,
  SAMPLE_COMMAND,
} from "./machineStats.ts";
import type { MachinePaths, OwnerPaths } from "./paths.ts";
import {
  AGENT_WORK_PATH,
  isOverlayMount,
  type ResetResult,
  type SharedMount,
} from "./Runner.ts";
import {
  type MachineSettings,
  readMachineSettings,
  sizeInBytes,
} from "./settings.ts";

export const MACHINE_DAEMON_PATH = "/usr/local/lib/agent-orchestrator/pi-env";
const MACHINE_HOSTNAME = "machine";
const CLOSE_TIMEOUT_MS = 10_000;
const SAMPLE_BACKOFF_INTERVALS = 6;
const SYNC_INTERVAL_MS = 30_000;
const TRIM_DELAY_MS = 40_000;
const GUEST_COMMAND_TIMEOUT_MS = 30_000;
const INIT_MODULE_SYSCALL = { arm64: 105, x64: 175 } as const;

export function loadBalloonScript(arch: keyof typeof INIT_MODULE_SYSCALL) {
  const load = `local $/; my $m = <STDIN>; my $p = ""; syscall(${String(INIT_MODULE_SYSCALL[arch])}, $m, length($m), $p) == 0 or die "init_module: $!\\n"`;
  return `if [ ! -d /sys/module/virtio_balloon ]; then gzip -dc "/usr/lib/modules/$(uname -r)/kernel/drivers/virtio/virtio_balloon.ko.gz" | perl -e '${load}'; fi`;
}

export const SYNC_COMMAND = ["/bin/sh", "-c", "sync; sync"];
export const TRIM_COMMAND = [
  "/bin/sh",
  "-c",
  "sync && echo 1 > /proc/sys/vm/drop_caches",
];
const LONGEST_SOCKET_NAME = "gondolin-virtio-ingress-00000000.sock";
const MAX_SOCKET_PATH_BYTES = 107;
export const WORK_DISK_SERIAL = "agent-work";

type WorkDisk = { path: string; format: boolean };

const DEATH_CONSEQUENCES =
  "Background processes ended, and changes from about the last 30 seconds can be lost.";

function deathNotice(outOfMemory: boolean): string {
  return outOfMemory
    ? `The machine was killed because memory ran out. A command that was running may have partly run. ${DEATH_CONSEQUENCES}`
    : `The machine stopped unexpectedly. A command that was running may have partly run. ${DEATH_CONSEQUENCES}`;
}

const SAVE_FAILED_NOTICE =
  "The machine's disk could not be saved. Changes outside /work since its last save are lost, including installed software. /work is kept.";

type Notice = { text: Promise<string>; due: boolean };

type EndPlan = { save: boolean; flushMs: number; limitMs: number };
type EndResult = "saved" | "discarded" | "failed" | "stuck";

const SAVE: EndPlan = { save: true, flushMs: 30_000, limitMs: 120_000 };
const SAVE_AT_SHUTDOWN: EndPlan = { ...SAVE, limitMs: 50_000 };
const DISCARD: EndPlan = { save: false, flushMs: 10_000, limitMs: 28_000 };
const RESET_TIMEOUT_MS = 29_000;
const BOOT_TIMEOUT_MS = 180_000;
const TERMINATE_MS = 3_000;
const KILL_MS = 10_000;
const DISPOSE_MS = 5_000;
const EXIT_POLL_MS = 100;
const LOSS_DETECTION_MS = 1_000;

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
  lost: PromiseWithResolvers<Notice>;
};

type Boot = {
  signal: AbortSignal;
  vm?: MachineVm;
  outOfMemory?: Promise<boolean>;
};

type State =
  | { kind: "stopped" }
  | { kind: "booting"; promise: Promise<Running>; abort: () => void }
  | { kind: "running"; running: Running }
  | { kind: "stopping"; promise: Promise<EndResult>; abort: () => void }
  | { kind: "stuck"; vm: MachineVm; save: boolean }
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
  readonly #idleWaiters = new Set<() => void>();
  #sampling: Promise<unknown> | undefined;
  #sampleAfter = 0;
  readonly #stopListeners = new Set<() => void>();
  readonly #notices = new Set<Notice>();
  #resetting = false;

  constructor(private readonly deps: MachineDeps) {}

  public get state(): State["kind"] {
    return this.#state.kind;
  }

  public acquire(
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<SshEndpoint> {
    if (this.#resetting) {
      return Promise.reject(
        new MachineUnavailableError(
          "it is being reset. Try again in a moment.",
        ),
      );
    }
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
    if (this.idleSince !== undefined) void this.#save();
  }

  public get stuck(): MachineWaitError | undefined {
    this.#forgetExitedVm();
    return this.#state.kind === "stuck"
      ? new MachineWaitError(
          "its old VM has not exited yet. The call did not run. Try again later.",
        )
      : undefined;
  }

  public loss(): (signal?: AbortSignal) => Promise<string | undefined> {
    for (const notice of this.#notices) notice.due = true;
    const lost =
      this.#state.kind === "running"
        ? this.#state.running.lost.promise
        : undefined;
    return async (signal) => {
      if (lost === undefined) return undefined;
      const notice = await within(LOSS_DETECTION_MS, lost, signal);
      if (notice === TIMED_OUT) return undefined;
      this.#notices.delete(notice);
      return notice.text;
    };
  }

  public async takeNotice(): Promise<string | undefined> {
    const due = [...this.#notices].filter((notice) => notice.due);
    for (const notice of due) this.#notices.delete(notice);
    const texts = await Promise.all(due.map((notice) => notice.text));
    return texts.length === 0 ? undefined : texts.join(" ");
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
        case "stuck":
          throw this.stuck ?? new MachineUnavailableError("try again");
        case "stopped": {
          if (this.#closing !== undefined) {
            throw new MachineUnavailableError("the server is shutting down");
          }
          const controller = new AbortController();
          const promise = this.#boot(settings, controller);
          this.#state = {
            kind: "booting",
            promise,
            abort: () => {
              controller.abort();
            },
          };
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
      if (this.#active === 0) for (const finish of this.#idleWaiters) finish();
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
    const result = await this.#stop(SAVE_AT_SHUTDOWN);
    if (result === "failed" || result === "stuck") {
      this.deps.logger.error(
        { owner: this.deps.owner, result },
        "The machine was not saved before the shutdown",
      );
    }
    this.#state = { kind: "closed" };
  }

  public async stop(): Promise<void> {
    this.deps.capacity?.cancel(this);
    await this.#stop(SAVE);
  }

  async #stop(plan: EndPlan): Promise<EndResult | undefined> {
    this.#cancelIdleStop();
    this.#cancelTrim();
    const graceMs = this.deps.closeTimeoutMs ?? CLOSE_TIMEOUT_MS;
    const graceEnds = Date.now() + graceMs;
    if (!(await this.#waitForIdle(graceMs))) {
      this.deps.logger.warn(
        { owner: this.deps.owner, active: this.#active },
        "Saving a machine with calls still running",
      );
    }
    this.#forgetExitedVm();
    if (this.#state.kind === "booting") {
      const { promise, abort } = this.#state;
      const booted = promise.catch(() => undefined);
      const waited = await within(graceEnds - Date.now(), booted);
      if (waited === TIMED_OUT) {
        abort();
        await booted;
      }
    }
    const state = this.#state;
    if (state.kind === "running") return this.#save(plan);
    if (state.kind === "stuck") return "stuck";
    if (state.kind !== "stopping") return undefined;
    const ended = await within(plan.limitMs, state.promise);
    if (ended !== TIMED_OUT) return ended;
    state.abort();
    return "failed";
  }

  public async reset(removeDisks: () => Promise<void>): Promise<ResetResult> {
    if (this.#resetting || this.busy) return "busy";
    if (this.closing) return { failed: "SHUTTING_DOWN" };
    this.#resetting = true;
    try {
      const ended = await within(RESET_TIMEOUT_MS, this.#discard());
      if (ended === TIMED_OUT) return { failed: "TIMED_OUT" };
      if (ended === "stuck") return { failed: "STILL_RUNNING" };
      await removeDisks();
      this.#notices.clear();
      return "reset";
    } finally {
      this.#resetting = false;
    }
  }

  async #discard(): Promise<EndResult | undefined> {
    const state = this.#state;
    if (state.kind === "running") return this.#end(state.running.vm, DISCARD);
    if (state.kind === "stuck") return this.#end(state.vm, DISCARD);
    if (state.kind !== "stopping") return undefined;
    const timer = setTimeout(state.abort, DISCARD.flushMs);
    try {
      return await state.promise;
    } finally {
      clearTimeout(timer);
    }
  }

  async #waitForIdle(timeoutMs: number): Promise<boolean> {
    if (this.#active === 0) return true;
    const idle = Promise.withResolvers<undefined>();
    const finish = () => {
      idle.resolve(undefined);
    };
    this.#idleWaiters.add(finish);
    try {
      return (await within(timeoutMs, idle.promise)) !== TIMED_OUT;
    } finally {
      this.#idleWaiters.delete(finish);
    }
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
        void this.#save();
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
    if (state.kind === "running" && !state.running.vm.isRunning())
      this.#died(state.running, Promise.resolve(false));
    if (state.kind === "stuck" && !state.vm.isRunning())
      void this.#end(state.vm, { ...SAVE, save: state.save });
  }

  #exited(vm: MachineVm, { outOfMemory }: VmExit) {
    const state = this.#state;
    if (state.kind === "running" && state.running.vm === vm)
      this.#died(state.running, outOfMemory);
    else if (state.kind === "stuck" && state.vm === vm) this.#forgetExitedVm();
  }

  #died({ vm, lost }: Running, outOfMemory: Promise<boolean>) {
    const notice = this.#notify(outOfMemory.then(deathNotice));
    lost.resolve(notice);
    void outOfMemory.then((killed) => {
      this.deps.logger.warn(
        { owner: this.deps.owner, outOfMemory: killed },
        "A machine exited unexpectedly",
      );
    });
    void this.#end(vm, SAVE);
  }

  #notify(text: Promise<string>): Notice {
    const notice = { text, due: false };
    this.#notices.add(notice);
    return notice;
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

  async #save(plan = SAVE): Promise<EndResult | undefined> {
    const state = this.#state;
    return state.kind === "running"
      ? this.#end(state.running.vm, plan)
      : undefined;
  }

  #end(vm: MachineVm, plan: EndPlan): Promise<EndResult> {
    this.#cancelIdleStop();
    this.#cancelTrim();
    this.#stopSync();
    this.#notifyStop();
    const save = this.#state.kind === "stuck" ? this.#state.save : true;
    const controller = new AbortController();
    const promise = this.#endVm(vm, plan, controller.signal).then((result) => {
      if (this.#state.kind === "stopping" && this.#state.promise === promise) {
        if (result === "stuck") {
          this.#state = { kind: "stuck", vm, save };
        } else {
          this.#state = { kind: "stopped" };
          this.deps.capacity?.release(this);
        }
      }
      return result;
    });
    this.#state = {
      kind: "stopping",
      promise,
      abort: () => {
        controller.abort();
      },
    };
    return promise;
  }

  async #endVm(
    vm: MachineVm,
    plan: EndPlan,
    aborted: AbortSignal,
  ): Promise<EndResult> {
    const { logger, owner, ownerPaths } = this.deps;
    const started = Date.now();
    if (vm.isRunning()) {
      await this.#flush(vm, plan.flushMs, aborted);
      if (!(await this.#terminate(vm))) return "stuck";
    }
    if (!plan.save || aborted.aborted) {
      await this.#dispose(vm);
      return "discarded";
    }
    const expired = new AbortController();
    try {
      const saved = await within(
        plan.limitMs - (Date.now() - started),
        vm.checkpoint(
          ownerPaths.rootDisk,
          AbortSignal.any([aborted, expired.signal]),
        ),
        aborted,
      );
      if (saved === TIMED_OUT) throw new Error("The save took too long");
      // Logs the agent ID, the duration and the disk size, no user data.
      // bearer:disable javascript_lang_logger_leak
      logger.info(
        {
          owner,
          durationMs: Date.now() - started,
          bytes: statSync(ownerPaths.rootDisk).size,
        },
        "Saved and stopped a machine",
      );
      return "saved";
    } catch (error) {
      expired.abort();
      await this.#dispose(vm);
      if (aborted.aborted) return "discarded";
      // Logs the agent ID and the save error, which can include host paths and qemu-img output, no user data.
      // bearer:disable javascript_lang_logger_leak
      logger.error(
        { err: error, owner },
        "Could not save a machine; changes since its last save are lost",
      );
      this.#notify(Promise.resolve(SAVE_FAILED_NOTICE));
      return "failed";
    }
  }

  async #flush(vm: MachineVm, timeoutMs: number, aborted: AbortSignal) {
    const controller = new AbortController();
    const flushed = await within(
      timeoutMs,
      vm
        .exec(SYNC_COMMAND, { signal: controller.signal })
        .then(({ exitCode }) => exitCode === 0)
        .catch(() => false),
      aborted,
    );
    controller.abort();
    if (flushed !== true) {
      this.deps.logger.warn(
        { owner: this.deps.owner },
        "A machine did not flush its files before it was stopped",
      );
    }
  }

  async #terminate(vm: MachineVm): Promise<boolean> {
    vm.kill("SIGTERM");
    if (await exits(vm, TERMINATE_MS)) return true;
    vm.kill("SIGKILL");
    if (await exits(vm, KILL_MS)) return true;
    this.deps.logger.error(
      { owner: this.deps.owner },
      "The VM of a machine does not exit",
    );
    return false;
  }

  async #dispose(vm: MachineVm) {
    await within(
      DISPOSE_MS,
      vm.close().catch(() => undefined),
    );
  }

  async #boot(
    settings: MachineSettings | undefined,
    controller: AbortController,
  ): Promise<Running> {
    const boot: Boot = { signal: controller.signal };
    try {
      const running = await within(
        BOOT_TIMEOUT_MS,
        this.#start(settings, boot, () => {
          controller.abort();
        }),
        controller.signal,
      );
      if (running === TIMED_OUT) throw new Error("The start was stopped");
      return running;
    } catch (error) {
      controller.abort();
      const { vm } = boot;
      if (vm !== undefined) {
        if (vm.isRunning() && !(await this.#terminate(vm)))
          this.#state = { kind: "stuck", vm, save: false };
        else await this.#dispose(vm);
      }
      if (error instanceof MachineUnavailableError) throw error;
      this.deps.logger.error(
        { err: error, owner: this.deps.owner },
        "Could not start a machine",
      );
      if (await boot.outOfMemory) {
        throw new MachineWaitError(
          "it was killed during its start because memory ran out. The call did not run. Try again later.",
          { cause: error },
        );
      }
      throw new MachineUnavailableError(
        "it failed to start. The server log has the details.",
        { cause: error },
      );
    }
  }

  async #start(
    snapshot: MachineSettings | undefined,
    boot: Boot,
    abort: () => void,
  ): Promise<Running> {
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
    if (boot.signal.aborted) {
      await this.#dispose(vm);
      throw new Error("The start was stopped");
    }
    boot.vm = vm;
    vm.onExit((exit) => {
      boot.outOfMemory = exit.outOfMemory;
      abort();
      this.#exited(vm, exit);
    });
    await this.#prepare(vm, source);
    await this.#mountWorkDisk(vm, workDisk);
    await checkedExec(vm, SYNC_COMMAND);
    const ssh = await vm.enableSsh();
    this.deps.logger.info(
      { owner, source: source.kind, durationMs: Date.now() - started },
      "Started a machine",
    );
    return {
      vm,
      ssh,
      idleStopMs: settings.idleStopMinutes * 60_000,
      lost: Promise.withResolvers<Notice>(),
    };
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

async function exits(vm: MachineVm, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (vm.isRunning()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, EXIT_POLL_MS));
  }
  return true;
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
