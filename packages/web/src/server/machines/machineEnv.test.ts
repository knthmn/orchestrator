// @vitest-environment node
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Connection, localDaemon } from "@earendil-works/pi-env";
import { pino } from "pino";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { MachineConnection, machineEnv } from "@/server/machines/machineEnv";
import { MachineWaitError } from "@/server/machines/machineErrors";

const context = BACKGROUND_CONTEXT;
const logger = pino({ level: "silent" });

function fakeMachine() {
  const stopListeners = new Set<() => void>();
  const machine = {
    starts: 0,
    held: 0,
    maxHeld: 0,
    failure: undefined as Error | undefined,
    acquire() {
      machine.starts++;
      if (machine.failure !== undefined) {
        return Promise.reject(machine.failure);
      }
      return Promise.resolve({
        host: "127.0.0.1",
        port: 22,
        user: "root",
        identityFile: "/key",
      });
    },
    hold() {
      machine.held++;
      machine.maxHeld = Math.max(machine.maxHeld, machine.held);
      return () => {
        machine.held--;
      };
    },
    lossReason: undefined as string | undefined,
    loss() {
      return () => Promise.resolve(machine.lossReason);
    },
    onStop(listener: () => void) {
      stopListeners.add(listener);
      return () => stopListeners.delete(listener);
    },
    stop() {
      for (const listener of stopListeners) listener();
    },
  };
  return machine;
}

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

describe("machineEnv", () => {
  let dir: string;
  let other: string;
  let machine: ReturnType<typeof fakeMachine>;
  let connection: MachineConnection;

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "machine-env-")));
    other = await realpath(await mkdtemp(join(tmpdir(), "machine-env-")));
    machine = fakeMachine();
    connection = new MachineConnection(machine, logger, () => [localDaemon()]);
  });

  afterEach(async () => {
    await connection.close();
    await rm(dir, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  });

  it("starts the machine lazily and holds it during each call", async () => {
    const env = machineEnv(machine, connection, "machine:a", dir);

    expect(env.id).toBe("machine:a");
    expect(env.cwd).toBe(dir);
    expect(machine.starts).toBe(0);

    expect(await run(env, "pwd")).toBe(dir);
    expect(machine.starts).toBe(1);
    expect(machine.maxHeld).toBe(1);
    expect(machine.held).toBe(0);
  });

  it("keeps the cwd of each environment on one connection", async () => {
    const first = machineEnv(machine, connection, "machine:a", dir);
    const second = machineEnv(machine, connection, "machine:a", other);

    const [a, b] = await Promise.all([run(first, "pwd"), run(second, "pwd")]);

    expect([a, b]).toEqual([dir, other]);
    second.cwd = dir;
    expect(await run(second, "pwd")).toBe(dir);
    expect(machine.maxHeld).toBe(2);
  });

  it("connects again after the machine stopped", async () => {
    const env = machineEnv(machine, connection, "machine:a", dir);
    await run(env, "true");

    machine.stop();

    expect(await run(env, "pwd")).toBe(dir);
    expect(machine.starts).toBe(2);
  });

  it("waits for the connection of a stopped machine and logs a failed close", async () => {
    const env = machineEnv(machine, connection, "machine:a", dir);
    await run(env, "true");
    const failure = new Error("close failed");
    let fail = () => {};
    const close = vi.spyOn(Connection.prototype, "close").mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = () => {
          reject(failure);
        };
      }),
    );
    const warn = vi.spyOn(logger, "warn");
    const current = await connection.get();
    try {
      machine.stop();
      let closed = false;
      const closing = connection.close().then(() => {
        closed = true;
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(closed).toBe(false);

      fail();
      await closing;

      expect(warn).toHaveBeenCalledExactlyOnceWith(
        { err: failure },
        expect.any(String),
      );
    } finally {
      close.mockRestore();
      warn.mockRestore();
      await current.close();
    }
  });

  it("preserves capacity failures for command and file callers", async () => {
    machine.failure = new MachineWaitError("no machine slot");
    const env = machineEnv(machine, connection, "machine:a", dir);
    const home = await env.createTempDir("test-", context);
    const exec = await env.exec("true", undefined, context);
    expect(!home.ok && home.error.cause).toBe(machine.failure);
    expect(!exec.ok && exec.error.cause).toBe(machine.failure);
  });

  it("reports the loss of the VM to the running command", async () => {
    const env = machineEnv(machine, connection, "machine:a", dir);
    await run(env, "true");
    const running = env.exec("sleep 30", undefined, context);
    await new Promise((resolve) => setTimeout(resolve, 200));
    machine.lossReason = "The machine was killed";
    machine.stop();
    const result = await running;
    expect(result.ok ? "" : result.error.message).toBe(
      "The machine was killed",
    );
  });

  it("returns the reason when the machine cannot start", async () => {
    machine.failure = new Error("The machine is unavailable: no image");
    const env = machineEnv(machine, connection, "machine:a", dir);

    const result = await env.exec("true", undefined, context);

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error.message).toContain("no image");
    expect(machine.held).toBe(0);
  });
});
