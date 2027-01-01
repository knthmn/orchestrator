import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { packagedDaemon } from "@earendil-works/pi-env";
import type { Logger } from "pino";

import type { Accelerator, MachineDriver } from "./driver.ts";
import { createGondolinDriver, detectAccelerator } from "./gondolinDriver.ts";
import { machineArch } from "./images.ts";
import {
  claimDataDir,
  orphanedVmPids,
  releaseDataDir,
  removeOrphanedFiles,
  stopOrphanedVms,
} from "./leftovers.ts";
import {
  Machine,
  type MachineDeps,
  MachineUnavailableError,
} from "./Machine.ts";
import { MachineCapacity, type IdleOwners } from "./MachineCapacity.ts";
import {
  type DaemonCommand,
  MachineConnection,
  machineEnv,
} from "./machineEnv.ts";
import {
  cpuPercent,
  type MachineSample,
  type MachineStatus,
} from "./machineStats.ts";
import { type MachinePaths, ownerPaths } from "./paths.ts";
import { PlaceholderRegistry } from "./placeholders.ts";
import type { ResetResult, Runner, SharedMount } from "./Runner.ts";

export type Leftovers = {
  claim: () => number | undefined;
  release: () => void;
  stopVms: () => number[];
  remaining: () => number[];
  removeFiles: () => string[];
  onExit: (listener: () => void) => void;
};

export type GondolinRunnerDeps = {
  logger: Logger;
  paths: MachinePaths;
  driver?: MachineDriver;
  accelerator?: () => Accelerator;
  daemonFile?: string;
  daemonCommand?: DaemonCommand;
  leftovers?: Leftovers;
  settings?: MachineDeps["settings"];
  sampleIntervalMs?: number;
  idleOwners?: IdleOwners;
};

const SAMPLE_INTERVAL_MS = 5_000;

type OwnedMachine = { machine: Machine; connection: MachineConnection };

type Stats = {
  sample: MachineSample;
  cpuPercent: number | undefined;
  sampledAt: number;
};

export class GondolinRunner implements Runner {
  readonly placeholders = new PlaceholderRegistry();
  readonly #machines = new Map<string, OwnedMachine>();
  readonly #sharedMounts = new Map<string, SharedMount>();
  #driver: MachineDriver | undefined;
  readonly #stats = new Map<string, Stats>();
  #reconciliation: Promise<void> | undefined;
  #claimed = false;
  #closing: Promise<void> | undefined;
  #sampler: ReturnType<typeof setInterval> | undefined;
  readonly #sampling = new Set<string>();
  readonly #resetting = new Set<string>();

  readonly #capacity: MachineCapacity;

  constructor(private readonly deps: GondolinRunnerDeps) {
    this.#capacity = new MachineCapacity(deps.logger, deps.idleOwners);
  }

  public env(owner: string, cwd: string): ExecutionEnv {
    const { machine, connection } = this.#machine(owner);
    return machineEnv(machine, connection, machineEnvId(owner), cwd);
  }

  public setSharedMount(guestPath: string, mount: SharedMount): void {
    this.#sharedMounts.set(guestPath, mount);
  }

  public async stop(owner: string): Promise<void> {
    const owned = this.#machines.get(owner);
    if (owned === undefined) return;
    await owned.machine.close();
    await owned.connection.close();
    if (this.#machines.get(owner) === owned) this.#machines.delete(owner);
    this.#stats.delete(owner);
  }

  public async reset(
    owner: string,
    options: { deleteWork: boolean },
  ): Promise<ResetResult> {
    const files = ownerPaths(this.deps.paths, owner);
    if (this.#resetting.has(owner)) return "busy";
    if (this.#machines.get(owner)?.machine.busy === true) return "busy";
    this.#resetting.add(owner);
    try {
      const owned = this.#machines.get(owner);
      this.#machines.delete(owner);
      this.#stats.delete(owner);
      if (owned !== undefined) {
        await owned.machine.close();
        await owned.connection.close();
      }
      await rm(files.rootDisk, { force: true });
      await rm(files.orphanedRootDisk, { force: true });
      if (options.deleteWork) {
        await rm(files.workDisk, { force: true });
        await rm(files.newWorkDisk, { force: true });
      }
      this.deps.logger.info(
        { owner, deleteWork: options.deleteWork },
        "Reset a machine",
      );
      return "reset";
    } finally {
      this.#resetting.delete(owner);
    }
  }

  public status(owner: string): MachineStatus {
    const machine = this.#machines.get(owner)?.machine;
    if (!machine) return { state: "off" };
    const state = machine.state;
    if (state === "stopping") return { state: "saving" };
    if (this.#capacity.queued(machine)) return { state: "queued" };
    if (state === "booting") return { state: "starting" };
    if (state !== "running") return { state: "off" };
    const stats = this.#stats.get(owner);
    if (stats === undefined) return { state: "on" };
    return {
      state: "on",
      sampledAt: stats.sampledAt,
      memoryUsedBytes: stats.sample.memoryUsedBytes,
      memoryTotalBytes: stats.sample.memoryTotalBytes,
      ...(stats.cpuPercent === undefined
        ? {}
        : { cpuPercent: stats.cpuPercent }),
    };
  }

  public async sampleAll(): Promise<void> {
    await Promise.all(
      [...this.#machines].map(([owner, { machine }]) =>
        this.#sampleOne(owner, machine),
      ),
    );
  }

  async #sampleOne(owner: string, machine: Machine): Promise<void> {
    if (this.#sampling.has(owner)) return;
    this.#sampling.add(owner);
    try {
      const sample =
        machine.state === "running"
          ? await machine.sample(this.#sampleIntervalMs())
          : undefined;
      if (sample === undefined) {
        this.#stats.delete(owner);
        return;
      }
      const previous = this.#stats.get(owner)?.sample.cpu;
      this.#stats.set(owner, {
        sample,
        sampledAt: Date.now(),
        cpuPercent: cpuPercent(previous, sample.cpu),
      });
    } finally {
      this.#sampling.delete(owner);
    }
  }

  #sampleIntervalMs(): number {
    return this.deps.sampleIntervalMs ?? SAMPLE_INTERVAL_MS;
  }

  public stopAdmission(): void {
    this.#capacity.close();
  }

  public close(): Promise<void> {
    this.stopAdmission();
    if (this.#sampler !== undefined) {
      clearInterval(this.#sampler);
      this.#sampler = undefined;
    }
    this.#closing ??= Promise.all(
      [...this.#machines.values()].map(async ({ machine, connection }) => {
        await machine.close();
        await connection.close();
      }),
    ).then(() => undefined);
    return this.#closing;
  }

  #machine(owner: string): OwnedMachine {
    const existing = this.#machines.get(owner);
    if (existing !== undefined) return existing;
    const { logger, paths } = this.deps;
    const machine = new Machine({
      owner,
      capacity: this.#capacity,
      driver: (this.#driver ??=
        this.deps.driver ?? createGondolinDriver(paths)),
      paths,
      ownerPaths: ownerPaths(paths, owner),
      logger,
      accelerator: this.deps.accelerator ?? detectAccelerator,
      daemonFile:
        this.deps.daemonFile ??
        packagedDaemon({
          platform: "linux",
          arch: machineArch(),
        }),
      sharedMounts: () => this.#sharedMounts,
      httpHooks: () => this.placeholders.hooks(machineEnvId(owner), logger),
      beforeBoot: () => {
        if (this.#resetting.has(owner)) {
          throw new MachineUnavailableError(
            "it is being reset. Try again in a moment.",
          );
        }
        return this.#claimDataDir();
      },
      ...(this.deps.settings === undefined
        ? {}
        : { settings: this.deps.settings }),
    });
    machine.onStop(() => {
      this.#stats.delete(owner);
      this.placeholders.releaseOwner(machineEnvId(owner));
    });
    if (this.#closing !== undefined) void machine.close();
    const owned = {
      machine,
      connection: new MachineConnection(
        machine,
        logger,
        this.deps.daemonCommand,
      ),
    };
    this.#machines.set(owner, owned);
    this.#startSampler();
    return owned;
  }

  #startSampler() {
    if (this.#sampler !== undefined || this.#closing !== undefined) return;
    this.#sampler = setInterval(() => {
      void this.sampleAll();
    }, this.#sampleIntervalMs());
    this.#sampler.unref();
  }

  #claimDataDir() {
    this.#reconciliation ??= this.#reconcile().catch((error: unknown) => {
      this.#reconciliation = undefined;
      throw error;
    });
    return this.#reconciliation;
  }

  async #reconcile() {
    const { paths } = this.deps;
    const leftovers = this.deps.leftovers ?? systemLeftovers(paths);
    if (!this.#claimed) {
      const holder = leftovers.claim();
      if (holder !== undefined) {
        throw new MachineUnavailableError(
          `another server process (${String(holder)}) uses this DATA_DIR. If none runs, delete ${paths.lockFile}.`,
        );
      }
      this.#claimed = true;
      leftovers.onExit(() => {
        try {
          leftovers.stopVms();
          leftovers.release();
        } catch {
          return;
        }
      });
    }
    const stopped = leftovers.stopVms();
    const deadline = Date.now() + 5_000;
    while (leftovers.remaining().length > 0) {
      if (Date.now() >= deadline)
        throw new MachineUnavailableError(
          "a VM from the previous run has not exited. Try again later.",
        );
      await delay(100);
    }
    if (stopped.length > 0) {
      this.deps.logger.warn(
        { pids: stopped },
        "Stopped VMs left by an earlier crash",
      );
    }
    try {
      const removed = leftovers.removeFiles();
      if (removed.length > 0) {
        this.deps.logger.warn(
          { removed },
          "Removed VM files left by an earlier run",
        );
      }
    } catch (error) {
      this.deps.logger.warn(
        { err: error },
        "Could not clean up after an earlier crash",
      );
    }
  }
}

function machineEnvId(owner: string): string {
  return `machine:${owner}`;
}

function systemLeftovers(paths: MachinePaths): Leftovers {
  return {
    claim: () => {
      mkdirSync(paths.root, { recursive: true });
      return claimDataDir(paths.lockFile);
    },
    release: () => {
      releaseDataDir(paths.lockFile);
    },
    stopVms: () => stopOrphanedVms(paths.images),
    remaining: () => orphanedVmPids(paths.images),
    removeFiles: () => removeOrphanedFiles(paths.root, paths.temp),
    onExit: (listener) => {
      process.once("exit", listener);
    },
  };
}
