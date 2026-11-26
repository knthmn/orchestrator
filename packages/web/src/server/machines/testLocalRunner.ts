import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

import type { MachineStatus } from "./machineStats.ts";
import { AGENT_WORK_PATH, type Runner, type SharedMount } from "./Runner.ts";

export class TestLocalRunner implements Runner {
  readonly calls: { owner: string; cwd: string }[] = [];

  constructor(private readonly root: string) {}

  public workFolder(owner: string): string {
    return join(this.root, owner, "work");
  }

  public env(owner: string, cwd: string): ExecutionEnv {
    this.calls.push({ owner, cwd });
    const work = this.workFolder(owner);
    mkdirSync(work, { recursive: true });
    return new NodeExecutionEnv({
      cwd: cwd === AGENT_WORK_PATH ? work : cwd,
    });
  }

  readonly sharedMounts = new Map<string, SharedMount>();

  public setSharedMount(guestPath: string, mount: SharedMount): void {
    this.sharedMounts.set(guestPath, mount);
  }

  readonly stopped: string[] = [];

  public stop(owner: string): Promise<void> {
    this.stopped.push(owner);
    return Promise.resolve();
  }

  readonly statuses = new Map<string, MachineStatus>();

  public status(owner: string): MachineStatus {
    return this.statuses.get(owner) ?? { state: "off" };
  }

  public close(): Promise<void> {
    return Promise.resolve();
  }
}
