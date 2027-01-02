import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

import type { MachineStatus } from "./machineStats.ts";
import type { PlaceholderRegistry } from "./placeholders.ts";

export const MACHINE_START_TIMEOUT_MS = 120_000;
export const AGENT_WORK_PATH = "/work";

export type DirectMount = {
  hostPath: string;
  readOnly?: boolean;
};

/** A host folder of an overlay mount. Only the first layer can be writable. */
export type OverlayLayer = {
  id: string;
  hostPath: string;
  writable: boolean;
  names?: ReadonlySet<string>;
};

/**
 * A mount that shows the top-level folders of several host folders, chosen
 * per owner, as one folder. See `overlayProvider.ts`.
 */
export type OverlayMount = {
  layers: (owner: string) => readonly OverlayLayer[];
  prepare: (owner: string) => Promise<void>;
  onWrite: (owner: string, layerId: string, path: string) => void;
  /** Whether the server is replacing the folder `name` of a layer now. */
  rewriting?: (layerId: string, name: string) => boolean;
};

export type SharedMount = DirectMount | OverlayMount;

export function isOverlayMount(mount: SharedMount): mount is OverlayMount {
  return "layers" in mount;
}

export const RESET_FAILURES = [
  "STILL_RUNNING",
  "TIMED_OUT",
  "SHUTTING_DOWN",
] as const;
export type ResetFailure = (typeof RESET_FAILURES)[number];
export type ResetResult = "reset" | "busy" | { failed: ResetFailure };

export interface Runner {
  readonly placeholders: PlaceholderRegistry;
  env(owner: string, cwd: string): ExecutionEnv;
  setSharedMount(guestPath: string, mount: SharedMount): void;
  stop(owner: string): Promise<void>;
  reset(owner: string, options: { deleteWork: boolean }): Promise<ResetResult>;
  status(owner: string): MachineStatus;
  takeNotice(owner: string): Promise<string | undefined>;
  stopAdmission(): void;
  waitForIdle(timeoutMs: number): Promise<void>;
  close(): Promise<void>;
}
