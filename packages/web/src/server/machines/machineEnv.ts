import type { Context } from "@earendil-works/chord/context";
import {
  err,
  ExecutionError,
  type ExecutionEnv,
  FileError,
  type ShellExecOptions,
  toError,
} from "@earendil-works/pi-durable/env";
import { Connection, RemoteExecutionEnv } from "@earendil-works/pi-env";
import type { Logger } from "pino";

import type { SshEndpoint } from "./driver.ts";
import { MACHINE_DAEMON_PATH, type Machine } from "./Machine.ts";
import { MachineLostError } from "./machineErrors.ts";

type MachineControl = Pick<Machine, "acquire" | "hold" | "loss" | "onStop">;

export type DaemonCommand = (ssh: SshEndpoint) => readonly string[];

export class MachineConnection {
  #current: Connection | undefined;
  #closing: Promise<void> = Promise.resolve();

  constructor(
    private readonly machine: MachineControl,
    private readonly logger: Logger,
    private readonly daemonCommand: DaemonCommand = sshDaemonCommand,
  ) {
    machine.onStop(() => {
      void this.close();
    });
  }

  public async get(
    signal?: AbortSignal,
    timeoutMs?: number,
  ): Promise<Connection> {
    const endpoint = await this.machine.acquire(signal, timeoutMs);
    this.#current ??= new Connection({ command: this.daemonCommand(endpoint) });
    return this.#current;
  }

  public close(): Promise<void> {
    const current = this.#current;
    this.#current = undefined;
    if (current !== undefined) {
      const closed = current.close().catch((error: unknown) => {
        this.logger.warn(
          { err: error },
          "Could not close a machine connection",
        );
      });
      this.#closing = Promise.all([this.#closing, closed]).then(
        () => undefined,
      );
    }
    return this.#closing;
  }
}

export function machineEnv(
  machine: MachineControl,
  connection: MachineConnection,
  id: string,
  initialCwd: string,
): ExecutionEnv {
  let cwd = initialCwd;
  let env: RemoteExecutionEnv | undefined;

  return new Proxy({} as ExecutionEnv, {
    get(_target, property) {
      if (property === "cleanup")
        return (context: Context) => env?.cleanup(context) ?? Promise.resolve();
      if (property === "id") return id;
      if (property === "cwd") return cwd;
      const value: unknown = Reflect.get(
        RemoteExecutionEnv.prototype,
        property,
      );
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const release = machine.hold();
        try {
          const context = args.at(-1) as Context;
          let loss: ReturnType<MachineControl["loss"]>;
          try {
            const options =
              property === "exec"
                ? (args[1] as ShellExecOptions | undefined)
                : undefined;
            const timeout = options?.timeout;
            const started = Date.now();
            const ready = await connection.get(
              context.abortSignal,
              timeout === undefined ? undefined : timeout * 1000,
            );
            if (timeout !== undefined) {
              const remaining = timeout - (Date.now() - started) / 1000;
              if (remaining <= 0)
                return err(
                  new ExecutionError(
                    "timeout",
                    "The deadline passed before the command could run.",
                  ),
                );
              args[1] = { ...options, timeout: remaining };
            }
            context.abortSignal?.throwIfAborted();
            loss = machine.loss();
            if (env?.connection !== ready)
              env = new RemoteExecutionEnv({ connection: ready, id, cwd });
          } catch (error) {
            return failed(
              property,
              context.abortSignal?.aborted ? "aborted" : "unknown",
              toError(error),
            );
          }
          const method = Reflect.get(env, property) as (
            ...methodArgs: unknown[]
          ) => unknown;
          const result = await method.apply(env, args);
          if (!endedUnexpectedly(result)) return result;
          const reason = await loss(context.abortSignal);
          return reason === undefined
            ? result
            : failed(property, "unknown", new MachineLostError(reason));
        } finally {
          release();
        }
      };
    },
    set(_target, property, value) {
      if (property !== "cwd" || typeof value !== "string") return false;
      cwd = value;
      if (env) env.cwd = cwd;
      return true;
    },
    has(_target, property) {
      return (
        property === "id" ||
        property === "cwd" ||
        property in RemoteExecutionEnv.prototype
      );
    },
  });
}

function failed(
  property: string | symbol,
  code: "aborted" | "unknown",
  cause: Error,
) {
  return err(
    property === "exec"
      ? new ExecutionError(code, cause.message, cause)
      : new FileError(code, cause.message, undefined, cause),
  );
}

function endedUnexpectedly(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  const { ok, error } = result as {
    ok?: unknown;
    error?: { code?: unknown };
  };
  return ok === false && error?.code === "unknown";
}

function sshDaemonCommand(ssh: SshEndpoint): readonly string[] {
  return [
    "ssh",
    "-T",
    "-F",
    "/dev/null",
    "-i",
    ssh.identityFile,
    "-p",
    String(ssh.port),
    "-o",
    "BatchMode=yes",
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "StrictHostKeyChecking=no",
    "-o",
    "UserKnownHostsFile=/dev/null",
    "-o",
    "LogLevel=ERROR",
    `${ssh.user}@${ssh.host}`,
    "--",
    MACHINE_DAEMON_PATH,
  ];
}
