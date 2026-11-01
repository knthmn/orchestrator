import { mkdirSync } from "node:fs";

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
import { type MachinePaths, ownerPaths } from "./paths.ts";
import type { Runner, SharedMount } from "./Runner.ts";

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
};

type OwnedMachine = { machine: Machine; connection: MachineConnection };

export class GondolinRunner implements Runner {
  readonly #machines = new Map<string, OwnedMachine>();
  readonly #sharedMounts = new Map<string, SharedMount>();
  #driver: MachineDriver | undefined;
  #claimed = false;
  #closing: Promise<void> | undefined;

  constructor(private readonly deps: GondolinRunnerDeps) {}

  public env(owner: string, cwd: string): ExecutionEnv {
    const { machine, connection } = this.#machine(owner);
    return machineEnv(machine, connection, `machine:${owner}`, cwd);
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
  }

  public close(): Promise<void> {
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
      beforeBoot: () => {
        this.#claimDataDir();
      },
      ...(this.deps.settings === undefined
        ? {}
        : { settings: this.deps.settings }),
    });
    if (this.#closing !== undefined) void machine.close();
    const owned = {
      machine,
      connection: new MachineConnection(machine, this.deps.daemonCommand),
    };
    this.#machines.set(owner, owned);
    return owned;
  }

  #claimDataDir() {
    if (this.#claimed) return;
    const { paths } = this.deps;
    const leftovers = this.deps.leftovers ?? systemLeftovers(paths);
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
    try {
      const stopped = leftovers.stopVms();
      if (stopped.length > 0) {
        this.deps.logger.warn(
          { pids: stopped },
          "Stopped VMs left by an earlier crash",
        );
      }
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
    removeFiles: () => removeOrphanedFiles(paths.root, paths.temp),
    onExit: (listener) => {
      process.once("exit", listener);
    },
  };
}
