// @vitest-environment node
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { localDaemon } from "@earendil-works/pi-env";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { MachineConnection, machineEnv } from "@/server/machines/machineEnv";

const context = BACKGROUND_CONTEXT;

function fakeMachine() {
  const stopListeners = new Set<() => void>();
  const machine = {
    starts: 0,
    held: 0,
    maxHeld: 0,
    failure: undefined as Error | undefined,
    ensureRunning() {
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
    connection = new MachineConnection(machine, () => [localDaemon()]);
  });

  afterEach(async () => {
    connection.close();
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
    expect(machine.starts).toBe(1);
  });

  it("connects again after the machine stopped", async () => {
    const env = machineEnv(machine, connection, "machine:a", dir);
    await run(env, "true");

    machine.stop();

    expect(await run(env, "pwd")).toBe(dir);
    expect(machine.starts).toBe(2);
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
