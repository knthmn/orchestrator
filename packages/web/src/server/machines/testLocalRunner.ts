import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

import type { MachineStatus } from "./machineStats.ts";
import { PlaceholderRegistry } from "./placeholders.ts";
import {
  AGENT_WORK_PATH,
  type ResetFailure,
  type ResetResult,
  type Runner,
  type SharedMount,
} from "./Runner.ts";

export class TestLocalRunner implements Runner {
  readonly placeholders = new PlaceholderRegistry();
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

  readonly resets: { owner: string; deleteWork: boolean }[] = [];
  readonly busy = new Set<string>();
  resetFailure: ResetFailure | undefined;

  public reset(
    owner: string,
    options: { deleteWork: boolean },
  ): Promise<ResetResult> {
    if (this.busy.has(owner)) return Promise.resolve("busy");
    if (this.resetFailure !== undefined)
      return Promise.resolve({ failed: this.resetFailure });
    this.resets.push({ owner, deleteWork: options.deleteWork });
    if (options.deleteWork) {
      rmSync(this.workFolder(owner), { recursive: true, force: true });
    }
    return Promise.resolve("reset");
  }

  readonly statuses = new Map<string, MachineStatus>();

  public status(owner: string): MachineStatus {
    return this.statuses.get(owner) ?? { state: "off" };
  }

  readonly notices = new Map<string, string>();

  public takeNotice(owner: string): Promise<string | undefined> {
    const notice = this.notices.get(owner);
    this.notices.delete(owner);
    return Promise.resolve(notice);
  }

  public stopAdmission(): void {}

  public waitForIdle(): Promise<void> {
    return Promise.resolve();
  }

  public close(): Promise<void> {
    return Promise.resolve();
  }
}
