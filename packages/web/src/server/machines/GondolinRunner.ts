import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";

import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { packagedDaemon } from "@earendil-works/pi-env";
import type { Logger } from "pino";

import type { Accelerator, MachineDriver } from "./driver.ts";
import { createGondolinDriver, detectAccelerator } from "./gondolinDriver.ts";
import { machineArch } from "./images.ts";
import {
  claimDataDir,
  releaseDataDir,
  removeOrphanedFiles,
  stopOrphanedVms,
  waitForStoppedVms,
} from "./leftovers.ts";
import {
  Machine,
  type MachineDeps,
  MachineUnavailableError,
} from "./Machine.ts";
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
import {
  assertNoUnresolvedRootRecovery,
  hasExperimentalRootState,
  recoverRootDisks,
  stopRootCheckpointWriters,
} from "./rootRecovery.ts";
import type { ResetResult, Runner, SharedMount } from "./Runner.ts";

export type Leftovers = {
  claim: () => number | undefined;
  release: () => void;
  stopVms: () => number[];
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
  experimentalWorkspace?: (owner: string) => Promise<boolean>;
  sampleIntervalMs?: number;
};

const SAMPLE_INTERVAL_MS = 5_000;

type OwnedMachine = { machine: Machine; connection: MachineConnection };

type Stats = { sample: MachineSample; cpuPercent: number | undefined };

export class GondolinRunner implements Runner {
  readonly #machines = new Map<string, OwnedMachine>();
  readonly #sharedMounts = new Map<string, SharedMount>();
  #driver: MachineDriver | undefined;
  readonly #stats = new Map<string, Stats>();
  #claiming: Promise<void> | undefined;
  #closing: Promise<void> | undefined;
  #sampler: ReturnType<typeof setInterval> | undefined;
  readonly #sampling = new Set<string>();
  readonly #resetting = new Set<string>();

  constructor(private readonly deps: GondolinRunnerDeps) {}

  public env(owner: string, cwd: string): ExecutionEnv {
    const { machine, connection } = this.#machine(owner);
    return machineEnv(machine, connection, `machine:${owner}`, cwd);
  }

  public workFolder(owner: string): string {
    return ownerPaths(this.deps.paths, owner).work;
  }

  public setSharedMount(guestPath: string, mount: SharedMount): void {
    this.#sharedMounts.set(guestPath, mount);
  }

  public async stop(owner: string): Promise<void> {
    const owned = this.#machines.get(owner);
    if (owned === undefined) return;
    await owned.machine.close();
    owned.connection.close();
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
      if ((await this.deps.experimentalWorkspace?.(owner)) === true) {
        return "experimental-workspace";
      }
      const owned = this.#machines.get(owner);
      if (owned?.machine.busy === true) return "busy";
      assertNoUnresolvedRootRecovery(this.deps.paths, owner);
      this.#machines.delete(owner);
      this.#stats.delete(owner);
      if (owned !== undefined) {
        await owned.machine.close();
        owned.connection.close();
      }
      await rm(files.rootDisk, { force: true });
      await rm(files.orphanedRootDisk, { force: true });
      if (options.deleteWork) {
        await rm(files.work, { recursive: true, force: true });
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
    const state = this.#machines.get(owner)?.machine.state;
    if (state === "booting") return { state: "starting" };
    if (state !== "running") return { state: "off" };
    const stats = this.#stats.get(owner);
    if (stats === undefined) return { state: "on" };
    return {
      state: "on",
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
        cpuPercent: cpuPercent(previous, sample.cpu),
      });
    } finally {
      this.#sampling.delete(owner);
    }
  }

  #sampleIntervalMs(): number {
    return this.deps.sampleIntervalMs ?? SAMPLE_INTERVAL_MS;
  }

  public close(): Promise<void> {
    if (this.#sampler !== undefined) {
      clearInterval(this.#sampler);
      this.#sampler = undefined;
    }
    this.#closing ??= Promise.all(
      [...this.#machines.values()].map(async ({ machine, connection }) => {
        await machine.close();
        connection.close();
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
      experimentalWorkspace: () =>
        this.deps.experimentalWorkspace?.(owner) ?? Promise.resolve(false),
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
    machine.onStop(() => this.#stats.delete(owner));
    if (this.#closing !== undefined) void machine.close();
    const owned = {
      machine,
      connection: new MachineConnection(machine, this.deps.daemonCommand),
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

  async #claimDataDir(): Promise<void> {
    if (this.#claiming !== undefined) return this.#claiming;
    const claiming = this.#claimDataDirInternal();
    this.#claiming = claiming;
    try {
      await claiming;
    } catch (error) {
      this.#claiming = undefined;
      throw error;
    }
  }

  async #claimDataDirInternal(): Promise<void> {
    const { paths } = this.deps;
    const leftovers = this.deps.leftovers ?? systemLeftovers(paths);
    const holder = leftovers.claim();
    if (holder !== undefined) {
      throw new MachineUnavailableError(
        `another server process (${String(holder)}) uses this DATA_DIR. If none runs, delete ${paths.lockFile}.`,
      );
    }
    leftovers.onExit(() => {
      try {
        leftovers.stopVms();
        leftovers.release();
      } catch {
        return;
      }
    });
    try {
      await stopRootCheckpointWriters(paths);
      const stopped = leftovers.stopVms();
      if (stopped.length > 0) {
        this.deps.logger.warn(
          { pids: stopped },
          "Stopped VMs left by an earlier crash",
        );
      }
      await waitForStoppedVms(stopped);
      await recoverRootDisks(paths, this.deps.logger);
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
      throw new MachineUnavailableError(
        "previous machine writers could not be recovered safely",
        { cause: error },
      );
    }
  }
}

function systemLeftovers(paths: MachinePaths): Leftovers {
  return {
    claim: () => {
      mkdirSync(paths.root, { recursive: true });
      return claimDataDir(
        paths.lockFile,
        process.pid,
        undefined,
        hasExperimentalRootState(paths),
      );
    },
    release: () => {
      releaseDataDir(paths.lockFile);
    },
    stopVms: () =>
      stopOrphanedVms(
        paths.images,
        undefined,
        undefined,
        hasExperimentalRootState(paths),
      ),
    removeFiles: () => removeOrphanedFiles(paths.root, paths.temp),
    onExit: (listener) => {
      process.once("exit", listener);
    },
  };
}
