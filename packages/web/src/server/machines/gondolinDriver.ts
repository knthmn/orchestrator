import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  mkdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type {
  Accelerator,
  ExecResult,
  MachineDriver,
  MachineVm,
} from "./driver.ts";
import { configureGondolinState } from "./gondolinState.ts";
import { machineArch } from "./images.ts";
import { createOverlayProvider } from "./overlayProvider.ts";
import type { MachinePaths } from "./paths.ts";
import {
  prepareActiveRoot,
  publishRootCheckpoint,
  recordRootWriter,
  recoveryPaths,
} from "./rootRecovery.ts";
import { createScopeSkillsProvider } from "./scopeSkillsProvider.ts";

type Gondolin = typeof import("@earendil-works/gondolin");
type Vm = InstanceType<Gondolin["VM"]>;
type MountEntry = [
  string,
  (
    | InstanceType<Gondolin["RealFSProvider"]>
    | InstanceType<Gondolin["ReadonlyProvider"]>
  ),
];

export function createGondolinDriver(paths: MachinePaths): MachineDriver {
  configureGondolinState(paths);
  const qemuPath = writeQemuWrapper(paths.bin);
  let sdk: Promise<Gondolin> | undefined;
  const loadSdk = () => (sdk ??= import("@earendil-works/gondolin"));

  return {
    async checkpointImage(path) {
      const { VmCheckpoint } = await loadSdk();
      return VmCheckpoint.load(path).guestAssetBuildId;
    },
    async boot(source, settings, owner) {
      const gondolin = await loadSdk();
      const { VM, VmCheckpoint, RealFSProvider, ReadonlyProvider } = gondolin;
      const active =
        settings.experimentalWorkspace === true
          ? await prepareActiveRoot(paths, owner, source)
          : undefined;
      const options = {
        sandbox: {
          imagePath: source.imageDir,
          ...(active === undefined
            ? {}
            : {
                rootDiskPath: active,
                rootDiskFormat: "qcow2" as const,
                rootDiskDeleteOnClose: false,
              }),
          qemuPath,
          mitmCertDir: paths.gondolin.certs,
          ...(settings.accel === undefined ? {} : { accel: settings.accel }),
        },
        rootfs: { size: settings.diskSize },
        tmpfs: {},
        memory: settings.memory,
        cpus: settings.cpus,
        vfs: {
          mounts: Object.fromEntries(
            Object.entries(settings.mounts).map(([path, mount]): MountEntry => {
              if ("scopes" in mount) {
                return [
                  path,
                  createScopeSkillsProvider(gondolin, mount, writtenPaths),
                ];
              }
              if ("layers" in mount) {
                return [
                  path,
                  createOverlayProvider(gondolin, mount, writtenPaths),
                ];
              }
              const provider = new RealFSProvider(mount.hostPath);
              return [
                path,
                mount.readOnly ? new ReadonlyProvider(provider) : provider,
              ];
            }),
          ),
        },
        ...(Object.keys(settings.services).length === 0
          ? {}
          : { tcp: { hosts: { ...settings.services } } }),
        sessionLabel: "agent-orchestrator",
      };
      const vm =
        active === undefined && source.kind === "checkpoint"
          ? await VmCheckpoint.load(source.path).resume<Vm>(options)
          : await VM.create(options);
      return wrapVm(vm, active === undefined ? undefined : { paths, owner });
    },
  };
}

function wrapVm(
  vm: Vm,
  recovery: { paths: MachinePaths; owner: string } | undefined,
): MachineVm {
  let closeSsh: (() => Promise<void>) | undefined;
  const releaseSsh = async () => {
    const close = closeSsh;
    closeSsh = undefined;
    await close?.();
  };
  return {
    async exec(command, options) {
      const result = await vm.exec(
        [...command],
        options?.signal === undefined ? {} : { signal: options.signal },
      );
      return {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
      } satisfies ExecResult;
    },
    async writeFile(path, data) {
      await vm.fs.writeFile(path, data);
    },
    async enableSsh() {
      if (recovery)
        recordRootWriter(recovery.paths, recovery.owner, vm.getHostPid());
      const access = await vm.enableSsh({ user: "root" });
      closeSsh = () => access.close();
      return {
        host: access.host,
        port: access.port,
        user: access.user,
        identityFile: access.identityFile,
      };
    },
    isRunning() {
      const pid = vm.getHostPid();
      if (pid === null) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    async checkpoint(path) {
      await releaseSsh();
      if (recovery === undefined) {
        await vm.checkpoint(path);
        return;
      }
      const { paths, owner } = recovery;
      await vm.checkpoint(recoveryPaths(paths, owner).next);
      await publishRootCheckpoint(paths, owner);
    },
    async close() {
      await releaseSsh().catch(() => undefined);
      await vm.close();
    },
  };
}

function writeQemuWrapper(binDir: string): string {
  const qemu =
    machineArch() === "arm64" ? "qemu-system-aarch64" : "qemu-system-x86_64";
  const path = join(binDir, qemu);
  const temporary = `${path}.${String(process.pid)}`;
  mkdirSync(binDir, { recursive: true });
  writeFileSync(
    temporary,
    [
      "#!/usr/bin/perl",
      "use POSIX ();",
      "POSIX::setsid();",
      `exec { "${qemu}" } "${qemu}", @ARGV or die "${qemu}: $!\n";`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  renameSync(temporary, path);
  return path;
}

export function detectAccelerator(): Accelerator {
  if (process.platform === "darwin") {
    try {
      const support = execFileSync("sysctl", ["-n", "kern.hv_support"], {
        encoding: "utf8",
      }).trim();
      return support === "1"
        ? { available: true, accel: "hvf" }
        : { available: false, reason: "This Mac does not support HVF" };
    } catch {
      return { available: false, reason: "Could not check HVF support" };
    }
  }
  if (process.platform === "linux") {
    try {
      accessSync("/dev/kvm", constants.R_OK | constants.W_OK);
      return { available: true, accel: "kvm" };
    } catch {
      return {
        available: false,
        reason: "/dev/kvm is missing or not readable and writable",
      };
    }
  }
  return {
    available: false,
    reason: `Hardware acceleration is not supported on ${process.platform}`,
  };
}

const WRITE_OPS = new Set([
  "write",
  "writeFile",
  "truncate",
  "rename",
  "link",
  "unlink",
  "mkdir",
  "rmdir",
  "chmod",
]);

export function writtenPaths(context: {
  op: string;
  flags?: string | number | undefined;
  path?: string | undefined;
  oldPath?: string | undefined;
  newPath?: string | undefined;
}): string[] {
  if (!WRITE_OPS.has(context.op) && !opensForWrite(context)) return [];
  return [context.path, context.oldPath, context.newPath].filter(
    (path): path is string => path !== undefined,
  );
}

const WRITE_FLAGS =
  constants.O_WRONLY |
  constants.O_RDWR |
  constants.O_CREAT |
  constants.O_TRUNC |
  constants.O_APPEND;

function opensForWrite(context: {
  op: string;
  flags?: string | number | undefined;
}): boolean {
  if (context.op !== "open") return false;
  const { flags } = context;
  if (typeof flags === "string") return /[wa+]/.test(flags);
  return typeof flags === "number" && (flags & WRITE_FLAGS) !== 0;
}
