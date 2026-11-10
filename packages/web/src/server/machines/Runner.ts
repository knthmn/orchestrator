import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

export const AGENT_WORK_PATH = "/work";

export type SharedMount = {
  hostPath: string;
  readOnly?: boolean;
  onWrite?: (owner: string, path: string) => void;
};

export interface Runner {
  env(owner: string, cwd: string): ExecutionEnv;
  setSharedMount(guestPath: string, mount: SharedMount): void;
  stop(owner: string): Promise<void>;
  close(): Promise<void>;
}
