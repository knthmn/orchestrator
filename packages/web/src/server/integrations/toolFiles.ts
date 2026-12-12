import { constants, existsSync, type Stats } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { join, parse, posix, relative, sep } from "node:path";

import { ATTACHMENTS_GUEST_PATH } from "@/definitions/attachment.defn";
import { AGENT_WORK_PATH } from "@/server/machines/Runner";

export const TOOL_FILE_MAX_BYTES = 5 * 1024 * 1024;

export type ToolFile = { name: string; type: string; bytes: Uint8Array };

const SIGNATURES: {
  type: string;
  extension: string;
  matches: (head: Uint8Array) => boolean;
}[] = [
  {
    type: "image/png",
    extension: "png",
    matches: (head) =>
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
        (byte, index) => head[index] === byte,
      ),
  },
  {
    type: "image/jpeg",
    extension: "jpg",
    matches: (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff,
  },
  {
    type: "image/gif",
    extension: "gif",
    matches: (head) => String.fromCharCode(...head.subarray(0, 4)) === "GIF8",
  },
  {
    type: "image/webp",
    extension: "webp",
    matches: (head) =>
      String.fromCharCode(...head.subarray(0, 4)) === "RIFF" &&
      String.fromCharCode(...head.subarray(8, 12)) === "WEBP",
  },
];

export async function readToolFile(
  path: string,
  folders: { work: string | undefined; attachments: string },
): Promise<ToolFile | string> {
  const guest = posix.normalize(path.trim());
  const base = [
    [AGENT_WORK_PATH, folders.work],
    [ATTACHMENTS_GUEST_PATH, folders.attachments],
  ].find(([prefix]) => guest.startsWith(`${prefix ?? ""}/`));
  if (base === undefined) {
    return `${path} is not under ${AGENT_WORK_PATH} or ${ATTACHMENTS_GUEST_PATH}.`;
  }
  const [prefix = "", hostBase] = base;
  if (hostBase === undefined) {
    return `${path} is in an experimental guest workspace. This tool can only read files under ${ATTACHMENTS_GUEST_PATH} for this agent.`;
  }
  const outside = `${path} is not under ${prefix}.`;
  let realBase: string;
  let real: string;
  try {
    realBase = await realpath(hostBase);
    real = await realpath(join(realBase, guest.slice(prefix.length + 1)));
  } catch {
    return `${path} does not exist.`;
  }
  if (!within(realBase, real)) return outside;
  const handle = await open(
    real,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  ).catch(() => undefined);
  if (handle === undefined) return `${path} does not exist.`;
  try {
    const held = await handle.stat();
    const confined = await openedWithin(handle.fd, realBase, real, held);
    if (confined === undefined) return `${path} does not exist.`;
    if (!confined) return outside;
    if (!held.isFile()) return `${path} is not a file.`;
    if (held.size > TOOL_FILE_MAX_BYTES) {
      return `${path} is larger than ${String(TOOL_FILE_MAX_BYTES / 1024 / 1024)} MB.`;
    }
    const bytes = new Uint8Array(held.size);
    await handle.read(bytes, 0, held.size, 0);
    const signature = SIGNATURES.find((item) =>
      item.matches(bytes.subarray(0, 12)),
    );
    if (signature === undefined) {
      return `${path} is not a PNG, JPEG, GIF or WebP image.`;
    }
    return {
      name: `${parse(real).name || "image"}.${signature.extension}`,
      type: signature.type,
      bytes,
    };
  } finally {
    await handle.close();
  }
}

const FD_LINKS = existsSync("/proc/self/fd") ? "/proc/self/fd" : undefined;

async function openedWithin(
  fd: number,
  base: string,
  real: string,
  held: Stats,
): Promise<boolean | undefined> {
  try {
    if (FD_LINKS !== undefined) {
      return within(base, await realpath(`${FD_LINKS}/${String(fd)}`));
    }
    const again = await realpath(real);
    if (!within(base, again)) return false;
    const named = await stat(again);
    return named.dev === held.dev && named.ino === held.ino;
  } catch {
    return undefined;
  }
}

function within(base: string, path: string): boolean {
  const inside = relative(base, path);
  return inside !== "" && inside !== ".." && !inside.startsWith(`..${sep}`);
}
