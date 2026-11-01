import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

export const AGENT_WORK_PATH = "/work";

export interface Runner {
  env(owner: string, cwd: string): ExecutionEnv;
  close(): Promise<void>;
}
