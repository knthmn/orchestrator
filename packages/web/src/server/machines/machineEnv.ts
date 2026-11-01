import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Connection, RemoteExecutionEnv } from "@earendil-works/pi-env";

import type { SshEndpoint } from "./driver.ts";
import { MACHINE_DAEMON_PATH, type Machine } from "./Machine.ts";

type MachineControl = Pick<Machine, "ensureRunning" | "hold" | "onStop">;

export type DaemonCommand = (ssh: SshEndpoint) => readonly string[];

export class MachineConnection {
  #current: Connection | undefined;

  constructor(
    private readonly machine: MachineControl,
    private readonly daemonCommand: DaemonCommand = sshDaemonCommand,
  ) {
    machine.onStop(() => {
      this.close();
    });
  }

  public get(): Connection {
    this.#current ??= new Connection({
      command: async () =>
        this.daemonCommand(await this.machine.ensureRunning()),
    });
    return this.#current;
  }

  public close(): void {
    const closing = this.#current;
    this.#current = undefined;
    closing?.close();
  }
}

export function machineEnv(
  machine: MachineControl,
  connection: MachineConnection,
  id: string,
  initialCwd: string,
): ExecutionEnv {
  let cwd = initialCwd;
  const remote = () =>
    new RemoteExecutionEnv({ connection: connection.get(), id, cwd });

  return new Proxy({} as ExecutionEnv, {
    get(_target, property) {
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
          const env = remote();
          const method = Reflect.get(env, property) as (
            ...methodArgs: unknown[]
          ) => unknown;
          return await method.apply(env, args);
        } finally {
          release();
        }
      };
    },
    set(_target, property, value) {
      if (property !== "cwd" || typeof value !== "string") return false;
      cwd = value;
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
