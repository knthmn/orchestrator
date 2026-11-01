import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, posix, relative, resolve } from "node:path";

import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import { AGENT_WORK_PATH } from "./Runner.ts";

const RESERVED_GUEST_PATHS = [
  "/bin",
  "/boot",
  "/data",
  "/dev",
  "/etc",
  "/lib",
  "/lib64",
  "/proc",
  "/root",
  "/run",
  "/sbin",
  "/sys",
  "/tmp",
  "/usr",
  "/var",
  AGENT_WORK_PATH,
];

const size = z.string().regex(/^\d+[KMGT]?$/, "Use a size such as 2G or 512M");

const guestPath = z
  .string()
  .refine((path) => path.startsWith("/") && posix.normalize(path) === path, {
    message: "Use an absolute, normalized guest path",
  })
  .refine(
    (path) =>
      path !== "/" &&
      !RESERVED_GUEST_PATHS.some(
        (reserved) => path === reserved || path.startsWith(`${reserved}/`),
      ),
    { message: "This guest path is reserved" },
  );

const MachineMount = z.object({
  hostPath: z.string().refine(isAbsolute, "Use an absolute host path"),
  guestPath,
  readOnly: z.boolean().default(false),
});

const MachineSettingsSchema = z
  .object({
    memory: size.default("2G"),
    cpus: z.int().min(1).max(64).default(2),
    diskSize: size.default("16G"),
    idleStopMinutes: z.number().positive().max(35_000).default(5),
    allowSoftwareEmulation: z.boolean().default(false),
    mounts: z
      .array(MachineMount)
      .default([])
      .refine(
        (mounts) =>
          new Set(mounts.map((mount) => mount.guestPath)).size ===
          mounts.length,
        { message: "Each guest path can be mounted once" },
      ),
  })
  .strict();
export type MachineSettings = z.infer<typeof MachineSettingsSchema>;

export function readMachineSettings(
  file: string,
): Result<MachineSettings, string> {
  let raw: unknown = {};
  if (existsSync(file)) {
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      return err(`${file} is not valid JSON: ${String(error)}`);
    }
  }
  const parsed = MachineSettingsSchema.safeParse(raw);
  if (!parsed.success) {
    return err(`${file} is invalid: ${z.prettifyError(parsed.error)}`);
  }
  const dataDir = realPath(dirname(resolve(file)));
  for (const mount of parsed.data.mounts) {
    if (!isDirectory(mount.hostPath)) {
      return err(
        `${file} is invalid: the host path ${mount.hostPath} is not a folder`,
      );
    }
    const host = realPath(mount.hostPath);
    if (contains(host, dataDir) || contains(dataDir, host)) {
      return err(
        `${file} is invalid: the host path ${mount.hostPath} overlaps the data folder ${dataDir}`,
      );
    }
  }
  return ok(parsed.data);
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

function contains(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return inside === "" || (!inside.startsWith("..") && !isAbsolute(inside));
}
