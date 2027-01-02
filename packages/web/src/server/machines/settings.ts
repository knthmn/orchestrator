import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, posix, relative, resolve } from "node:path";

import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import { ATTACHMENTS_GUEST_PATH } from "../../definitions/attachment.defn.ts";
import { DOCS_GUEST_PATH } from "../../definitions/docs.defn.ts";
import { SKILLS_GUEST_PATH } from "../../definitions/skill.defn.ts";
import { INTEGRATIONS_GUEST_PATH } from "../integrations/clis.ts";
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
  INTEGRATIONS_GUEST_PATH,
  SKILLS_GUEST_PATH,
  ATTACHMENTS_GUEST_PATH,
  DOCS_GUEST_PATH,
  AGENT_WORK_PATH,
];

const SIZE_PATTERN = /^(\d+)([KMGT]?)$/;
const size = z.string().regex(SIZE_PATTERN, "Use a size such as 2G or 512M");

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

const PORT =
  "([1-9]\\d{0,3}|[1-5]\\d{4}|6[0-4]\\d{3}|65[0-4]\\d{2}|655[0-2]\\d|6553[0-5])";
const LABEL = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";

const guestService = z
  .string()
  .regex(
    new RegExp(`^${LABEL}(\\.${LABEL})*:${PORT}$`),
    "Use a lowercase guest host name and a port, such as postgres:5432",
  )
  .refine((key) => !/^[\d.]+:/.test(key), {
    message: "Use a host name, not an IP address",
  });

const hostAddress = z
  .string()
  .regex(
    new RegExp(`^([A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\]):${PORT}$`),
    "Use a host address and a port, such as 127.0.0.1:5432",
  );

const MachineSettingsSchema = z
  .object({
    memory: size.default("2G"),
    cpus: z.int().min(1).max(64).default(2),
    diskSize: size.default("16G"),
    workDiskSize: size.default("32G"),
    maxRunningMachines: z.int().positive().default(6),
    maxConcurrentStarts: z.int().positive().default(1),
    minFreeMemoryToStart: size.default("1G"),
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
    services: z.record(guestService, hostAddress).default({}),
  })
  .strict();
export type MachineSettings = z.infer<typeof MachineSettingsSchema>;

const SIZE_UNITS = { "": 1, K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 };

export function sizeInBytes(value: string): number {
  const match = SIZE_PATTERN.exec(value);
  if (match === null) throw new Error(`Invalid size: ${value}`);
  const [, digits = "0", unit = ""] = match;
  return Number(digits) * SIZE_UNITS[unit as keyof typeof SIZE_UNITS];
}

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
