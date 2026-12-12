import type { OverlayLayer, ScopeSkillsView } from "./Runner.ts";

export type MachineBootSource =
  | { kind: "image"; imageDir: string }
  | { kind: "checkpoint"; path: string; imageDir: string };

export type MachineMount =
  | {
      scopes: () => Promise<readonly ScopeSkillsView[]>;
      onWrite: (layerId: string, path: string) => void;
      rewriting?: (layerId: string, name: string) => boolean;
    }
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
  experimentalWorkspace?: boolean;
  mounts: MachineMounts;
  services: Readonly<Record<string, string>>;
};

export type ExecResult = { exitCode: number; stdout: string; stderr: string };

export type SshEndpoint = {
  host: string;
  port: number;
  user: string;
  identityFile: string;
};

export interface MachineVm {
  exec(
    command: readonly string[],
    options?: { signal?: AbortSignal },
  ): Promise<ExecResult>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  enableSsh(): Promise<SshEndpoint>;
  isRunning(): boolean;
  checkpoint(path: string): Promise<void>;
  close(): Promise<void>;
}

export interface MachineDriver {
  checkpointImage(path: string): Promise<string>;
  boot(
    source: MachineBootSource,
    settings: MachineVmSettings,
    owner: string,
  ): Promise<MachineVm>;
}

export type Accelerator =
  | { available: true; accel: string }
  | { available: false; reason: string };
