import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  mkdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { readOutOfMemoryKills } from "../metrics/memory.ts";
import type {
  Accelerator,
  ExecResult,
  MachineDriver,
  MachineVm,
  VmExit,
} from "./driver.ts";
import { configureGondolinState } from "./gondolinState.ts";
import { machineArch } from "./images.ts";
import { WORK_DISK_SERIAL } from "./Machine.ts";
import { createOverlayProvider } from "./overlayProvider.ts";
import type { MachinePaths } from "./paths.ts";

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
  let sdk: Promise<Gondolin> | undefined;
  const loadSdk = () => (sdk ??= import("@earendil-works/gondolin"));

  return {
    async checkpointImage(path) {
      const { VmCheckpoint } = await loadSdk();
      return VmCheckpoint.load(path).guestAssetBuildId;
    },
    async boot(source, settings) {
      const gondolin = await loadSdk();
      const killsBefore = await readOutOfMemoryKills();
      const { VM, VmCheckpoint, RealFSProvider, ReadonlyProvider } = gondolin;
      const options = {
        sandbox: {
          imagePath: source.imageDir,
          qemuPath: writeQemuWrapper(
            settings.workDisk.binDir,
            settings.workDisk.path,
          ),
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
        ...(settings.httpHooks === undefined
          ? {}
          : { httpHooks: settings.httpHooks }),
        sessionLabel: "agent-orchestrator",
      };
      const vm: Vm =
        source.kind === "checkpoint"
          ? await VmCheckpoint.load(source.path).resume<Vm>(options)
          : await VM.create(options);
      return wrapVm(vm, killsBefore);
    },
  };
}

export async function killedForMemory(
  exit: { signal: NodeJS.Signals | null; requested: boolean },
  killsBefore: number | undefined,
  readKills = readOutOfMemoryKills,
): Promise<boolean> {
  if (exit.signal !== "SIGKILL" || exit.requested) return false;
  const kills = await readKills();
  return (
    kills !== undefined && killsBefore !== undefined && kills > killsBefore
  );
}

function wrapVm(vm: Vm, killsBefore: number | undefined): MachineVm {
  let killed = false;
  let exited = false;
  const exitListeners: ((exit: VmExit) => void)[] = [];
  vm.onExit(({ signal, requested }) => {
    exited = true;
    const outOfMemory = killedForMemory(
      { signal, requested: killed || requested === true },
      killsBefore,
    );
    for (const listener of exitListeners) listener({ outOfMemory });
  });
  let closeSsh: (() => Promise<void>) | undefined;
  const releaseSsh = async () => {
    const close = closeSsh;
    closeSsh = undefined;
    await close?.();
  };
  const refuseRestart = () => {
    if (exited) throw new Error("The VM has exited");
  };
  return {
    async exec(command, options) {
      refuseRestart();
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
      refuseRestart();
      await vm.fs.writeFile(path, data);
    },
    async enableSsh() {
      refuseRestart();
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
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== "ESRCH";
      }
    },
    onExit(listener) {
      exitListeners.push(listener);
    },
    kill(signal) {
      const pid = vm.getHostPid();
      if (pid === null) return;
      killed = true;
      try {
        process.kill(pid, signal);
      } catch {
        return;
      }
    },
    async checkpoint(path, signal) {
      await releaseSsh();
      await vm.checkpoint(path, { signal });
    },
    async close() {
      await releaseSsh().catch(() => undefined);
      await vm.close();
    },
  };
}

const OUT_OF_MEMORY_SCORE = 1000;

export function qemuWrapperScript(qemu: string, workDisk: string): string {
  return [
    "#!/usr/bin/perl",
    "use POSIX ();",
    "POSIX::setsid();",
    `if (open(my $score, ">", "/proc/self/oom_score_adj")) { print $score "${String(OUT_OF_MEMORY_SCORE)}"; close($score); }`,
    `my $drive = 'file=${perlQuoted(workDisk.replaceAll(",", ",,"))},format=raw,if=none,id=work,cache=writeback,discard=unmap';`,
    'my $device = (grep { /^microvm(?:,|$)/ } @ARGV) ? "virtio-blk-device" : "virtio-blk-pci";',
    `push @ARGV, "-drive", $drive, "-device", "$device,drive=work,serial=${WORK_DISK_SERIAL}";`,
    `exec { "${qemu}" } "${qemu}", @ARGV or die "${qemu}: $!\n";`,
    "",
  ].join("\n");
}

function perlQuoted(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}

function writeQemuWrapper(binDir: string, workDisk: string): string {
  const qemu =
    machineArch() === "arm64" ? "qemu-system-aarch64" : "qemu-system-x86_64";
  const path = join(binDir, qemu);
  const temporary = `${path}.${String(process.pid)}`;
  mkdirSync(binDir, { recursive: true });
  writeFileSync(temporary, qemuWrapperScript(qemu, workDisk), { mode: 0o755 });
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
