import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

import type { MachineStatus } from "./machineStats.ts";

export const AGENT_WORK_PATH = "/work";

export type DirectMount = {
  hostPath: string;
  readOnly?: boolean;
};

/** A host folder of an overlay mount. Only the first layer can be writable. */
export type OverlayLayer = { id: string; hostPath: string; writable: boolean };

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

export type ScopeSkillsMount = {
  scopes: (owner: string) => Promise<readonly ScopeSkillsView[]>;
  onWrite: (owner: string, layerId: string, path: string) => void;
  rewriting?: (layerId: string, name: string) => boolean;
};

export type ScopeSkillsView = {
  slug: string;
  layers: readonly OverlayLayer[];
};

export type SharedMount = DirectMount | OverlayMount | ScopeSkillsMount;

export function isOverlayMount(mount: SharedMount): mount is OverlayMount {
  return "layers" in mount;
}

export type ResetResult = "reset" | "busy" | "experimental-workspace";

export interface Runner {
  env(owner: string, cwd: string): ExecutionEnv;
  workFolder(owner: string): string;
  setSharedMount(guestPath: string, mount: SharedMount): void;
  stop(owner: string): Promise<void>;
  reset(owner: string, options: { deleteWork: boolean }): Promise<ResetResult>;
  status(owner: string): MachineStatus;
  close(): Promise<void>;
}
