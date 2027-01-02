import type { Logger } from "pino";

import type { SshEndpoint } from "./driver.ts";
import type { Machine } from "./Machine.ts";
import { MachineUnavailableError, MachineWaitError } from "./machineErrors.ts";
import { MACHINE_START_TIMEOUT_MS } from "./Runner.ts";
import { type MachineSettings, sizeInBytes } from "./settings.ts";

type Waiter = (result: SshEndpoint | Error) => void;
type Requests = Set<Waiter>;

export type IdleOwners = (owners: string[]) => Promise<ReadonlySet<string>>;

export type FreeMemory = () => Promise<number | undefined>;

class CancelledError extends MachineUnavailableError {}

const RETRY_MS = 1_000;

export class MachineCapacity {
  readonly #queue = new Map<Machine, Requests>();
  readonly #starting = new Map<Machine, Requests>();
  readonly #occupied = new Set<Machine>();
  #limits:
    | Pick<MachineSettings, "maxRunningMachines" | "maxConcurrentStarts">
    | undefined;
  #closed = false;
  #checking = false;
  #readingMemory = false;
  #freeMemory: { bytes: number | undefined } | undefined;
  #memoryShort = false;
  #retry: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly logger: Logger,
    private readonly freeMemory: FreeMemory,
    private readonly idleOwners?: IdleOwners,
  ) {}

  queued(machine: Machine): boolean {
    return this.#queue.has(machine);
  }

  async acquire(
    machine: Machine,
    signal?: AbortSignal,
    timeoutMs = MACHINE_START_TIMEOUT_MS,
  ): Promise<SshEndpoint> {
    if (signal?.aborted) throw new CancelledError("the call was cancelled");
    const endpoint = machine.endpoint;
    if (endpoint) return endpoint;
    if (this.#closed || machine.closing)
      throw new MachineUnavailableError("the server is shutting down");
    const requests =
      this.#starting.get(machine) ??
      this.#queue.get(machine) ??
      new Set<Waiter>();
    if (!this.#starting.has(machine)) this.#queue.set(machine, requests);
    const since = Date.now();
    const limit = Math.min(timeoutMs, MACHINE_START_TIMEOUT_MS);
    return new Promise<SshEndpoint>((resolve, reject) => {
      const expired = () =>
        new MachineWaitError(
          this.#queue.has(machine) && this.#memoryShort
            ? `memory is short, and not enough became free within ${String(limit / 1000)} seconds. The call did not run. Try again later.`
            : this.#queue.has(machine)
              ? `no machine slot became available within ${String(limit / 1000)} seconds. The call did not run. Coordinate with other agents by message and retry later.`
              : `it did not start within ${String(limit / 1000)} seconds. The call did not run. Try again later.`,
        );
      const finish: Waiter = (result) => {
        if (!(result instanceof Error) && Date.now() - since >= limit)
          result = expired();
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        requests.delete(finish);
        if (requests.size === 0) this.#queue.delete(machine);
        this.logger.info(
          {
            owner: machine.owner,
            waitMs: Date.now() - since,
            ...this.#usage(),
            outcome: !(result instanceof Error)
              ? "ready"
              : result instanceof MachineWaitError
                ? "expired"
                : result instanceof CancelledError
                  ? "cancelled"
                  : "failed",
          },
          "Finished waiting for a machine",
        );
        if (result instanceof Error) reject(result);
        else resolve(result);
      };
      const abort = () => {
        finish(new CancelledError("the call was cancelled"));
      };
      const timer = setTimeout(() => {
        finish(expired());
      }, limit);
      signal?.addEventListener("abort", abort, { once: true });
      requests.add(finish);
      this.#admit();
    });
  }

  release(machine: Machine): void {
    this.#occupied.delete(machine);
    this.#admit();
  }

  cancel(machine: Machine): void {
    const requests = this.#queue.get(machine) ?? this.#starting.get(machine);
    if (requests)
      for (const finish of requests)
        finish(new CancelledError("the machine is closing"));
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#retry);
    for (const machine of this.#queue.keys()) this.cancel(machine);
    for (const machine of this.#starting.keys()) this.cancel(machine);
  }

  #usage() {
    return {
      queued: this.#queue.size,
      occupied: this.#occupied.size,
      starting: this.#starting.size,
      ...this.#limits,
    };
  }

  #admit(): void {
    clearTimeout(this.#retry);
    if (this.#closed || !this.#queue.size) return;
    for (const [machine, requests] of this.#queue) {
      const { stuck } = machine;
      if (stuck !== undefined) {
        for (const finish of requests) finish(stuck);
        continue;
      }
      if (this.#occupied.has(machine)) continue;
      let settings: MachineSettings;
      try {
        settings = machine.readSettings();
        this.#limits = {
          maxRunningMachines: settings.maxRunningMachines,
          maxConcurrentStarts: settings.maxConcurrentStarts,
        };
      } catch (error) {
        for (const finish of requests)
          finish(
            error instanceof Error
              ? error
              : new MachineUnavailableError("could not read machine settings"),
          );
        continue;
      }
      if (this.#starting.size >= settings.maxConcurrentStarts) break;
      if (this.#occupied.size >= settings.maxRunningMachines) {
        this.#memoryShort = false;
        this.#requestRoom(machine);
        break;
      }
      if (this.#othersRun()) {
        const free = this.#freeMemory;
        this.#freeMemory = undefined;
        if (free === undefined) {
          void this.#readFreeMemory();
          break;
        }
        this.#memoryShort =
          free.bytes !== undefined &&
          free.bytes < sizeInBytes(settings.minFreeMemoryToStart);
        if (this.#memoryShort) {
          this.#requestRoom(machine);
          break;
        }
      }
      this.#memoryShort = false;
      this.#queue.delete(machine);
      this.#starting.set(machine, requests);
      this.#occupied.add(machine);
      this.logger.info(
        {
          owner: machine.owner,
          ...this.#usage(),
        },
        "Admitted a machine",
      );
      void this.#start(machine, settings, requests);
    }
    if (this.#queue.size) {
      this.#retry = setTimeout(() => {
        this.#admit();
      }, RETRY_MS);
      this.#retry.unref();
    }
  }

  async #start(
    machine: Machine,
    settings: MachineSettings,
    requests: Requests,
  ) {
    try {
      const ssh = await machine.ensureRunning(settings);
      for (const finish of requests) finish(ssh);
    } catch (error) {
      if (machine.stuck === undefined) this.#occupied.delete(machine);
      for (const finish of requests)
        finish(
          error instanceof Error
            ? error
            : new MachineUnavailableError("startup failed"),
        );
    } finally {
      this.#starting.delete(machine);
      this.#admit();
    }
  }

  #othersRun() {
    return [...this.#occupied].some((machine) => machine.stuck === undefined);
  }

  async #readFreeMemory() {
    if (this.#readingMemory) return;
    this.#readingMemory = true;
    try {
      this.#freeMemory = { bytes: await this.freeMemory() };
    } catch (error) {
      this.#freeMemory = { bytes: undefined };
      this.logger.warn({ err: error }, "Could not read the free memory");
    } finally {
      this.#readingMemory = false;
    }
    this.#admit();
    this.#freeMemory = undefined;
  }

  #requestRoom(machine: Machine) {
    if (!this.#checking && this.idleOwners && !this.#stopping())
      void this.#makeRoom(machine, this.idleOwners);
  }

  #stopping() {
    return [...this.#occupied].some(
      (machine) => machine.state === "stopping" || machine.closing,
    );
  }

  async #makeRoom(head: Machine, idleOwners: IdleOwners) {
    const candidates = [...this.#occupied]
      .flatMap((machine) => {
        const since = machine.idleSince;
        return since === undefined ? [] : [{ machine, since }];
      })
      .sort((a, b) => a.since - b.since);
    if (!candidates.length) return;
    this.#checking = true;
    try {
      const idle = await idleOwners(
        candidates.map(({ machine }) => machine.owner),
      );
      if (
        this.#closed ||
        !this.#queue.has(head) ||
        this.#stopping() ||
        (!this.#memoryShort &&
          this.#occupied.size < head.readSettings().maxRunningMachines)
      )
        return;
      const candidate = candidates.find(
        ({ machine, since }) =>
          idle.has(machine.owner) && machine.idleSince === since,
      );
      candidate?.machine.reclaim();
    } catch (error) {
      this.logger.warn({ err: error }, "Could not check for idle machines");
    } finally {
      this.#checking = false;
    }
  }
}
