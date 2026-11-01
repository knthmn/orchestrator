import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

import { AGENT_WORK_PATH, type Runner } from "./Runner.ts";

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

  public close(): Promise<void> {
    return Promise.resolve();
  }
}
