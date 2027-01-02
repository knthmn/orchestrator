import type { HttpHooks } from "@earendil-works/gondolin";

import type { OverlayLayer } from "./Runner.ts";

export type MachineBootSource =
  | { kind: "image"; imageDir: string }
  | { kind: "checkpoint"; path: string; imageDir: string };

export type MachineMount =
  | {
      hostPath: string;
      readOnly: boolean;
    }
  | {
      layers: () => readonly OverlayLayer[];
      onWrite: (layerId: string, path: string) => void;
      rewriting?: (layerId: string, name: string) => boolean;
    };

export type MachineMounts = Readonly<Record<string, MachineMount>>;

export type MachineVmSettings = {
  memory: string;
  cpus: number;
  diskSize: string;
  accel: string | undefined;
  workDisk: { path: string; binDir: string };
  mounts: MachineMounts;
  services: Readonly<Record<string, string>>;
  httpHooks?: HttpHooks;
};

export type ExecResult = { exitCode: number; stdout: string; stderr: string };

export type SshEndpoint = {
  host: string;
  port: number;
  user: string;
  identityFile: string;
};

export type VmExit = { outOfMemory: Promise<boolean> };

export interface MachineVm {
  exec(
    command: readonly string[],
    options?: { signal?: AbortSignal },
  ): Promise<ExecResult>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  enableSsh(): Promise<SshEndpoint>;
  isRunning(): boolean;
  onExit(listener: (exit: VmExit) => void): void;
  kill(signal: "SIGTERM" | "SIGKILL"): void;
  checkpoint(path: string, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

export interface MachineDriver {
  checkpointImage(path: string): Promise<string>;
  boot(
    source: MachineBootSource,
    settings: MachineVmSettings,
  ): Promise<MachineVm>;
}

export type Accelerator =
  | { available: true; accel: string }
  | { available: false; reason: string };
