import { posix } from "node:path";

import {
  awaitWithContext,
  BACKGROUND_CONTEXT,
  type Context,
  withAbortSignal,
} from "@earendil-works/chord/context";
import type {
  BinaryReader,
  ExecutionEnv,
  FileError,
} from "@earendil-works/pi-durable/env";
import { isConnectionLost, RemoteError } from "@earendil-works/pi-env";

import { ATTACHMENTS_GUEST_PATH } from "@/definitions/attachment.defn";
import { AGENT_WORK_PATH } from "@/server/machines/Runner";

export const TOOL_FILE_MAX_BYTES = 5 * 1024 * 1024;
export const TOOL_FILE_READ_TIMEOUT_MS = 30_000;
export const MACHINE_START_TIMEOUT_MS = 120_000;

export type ToolFile = { name: string; type: string; bytes: Uint8Array };

const FOLDERS = [AGENT_WORK_PATH, ATTACHMENTS_GUEST_PATH];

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

class Refused extends Error {}

export async function reachMachine(
  env: ExecutionEnv,
  timeoutMs = MACHINE_START_TIMEOUT_MS,
  parent: Context = BACKGROUND_CONTEXT,
): Promise<string | undefined> {
  parent.abortSignal?.throwIfAborted();
  const context = withAbortSignal(AbortSignal.timeout(timeoutMs), parent);
  try {
    const reached = await awaitWithContext(
      env.canonicalPath("/", context),
      context,
    );
    if (reached.ok) return undefined;
    throw reached.error;
  } catch (error) {
    parent.abortSignal?.throwIfAborted();
    if (context.abortSignal?.aborted === true) {
      return `Your machine did not start within ${String(timeoutMs / 1000)} seconds, so its files could not be read.`;
    }
    return `Your machine could not be reached, so its files could not be read: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function readToolFile(
  path: string,
  env: ExecutionEnv,
  timeoutMs = TOOL_FILE_READ_TIMEOUT_MS,
): Promise<ToolFile | string> {
  const file = await readGuestFile(path.trim(), env, {
    folders: FOLDERS,
    maxBytes: TOOL_FILE_MAX_BYTES,
    timeoutMs,
  });
  if (typeof file === "string") return file;
  const signature = SIGNATURES.find((item) =>
    item.matches(file.bytes.subarray(0, 12)),
  );
  if (signature === undefined) {
    return `${path} is not a PNG, JPEG, GIF or WebP image.`;
  }
  return {
    name: `${posix.parse(file.realPath).name || "image"}.${signature.extension}`,
    type: signature.type,
    bytes: file.bytes,
  };
}

type GuestFile = { realPath: string; bytes: Uint8Array };

export async function readGuestFile(
  path: string,
  env: ExecutionEnv,
  {
    folders,
    maxBytes,
    timeoutMs,
  }: { folders: readonly string[]; maxBytes: number; timeoutMs: number },
  parent: Context = BACKGROUND_CONTEXT,
): Promise<GuestFile | string> {
  const guest = posix.normalize(path);
  const prefix = folders.find((folder) => guest.startsWith(`${folder}/`));
  if (prefix === undefined) {
    return `${path} is not under ${folders.join(" or ")}.`;
  }
  parent.abortSignal?.throwIfAborted();
  const context = withAbortSignal(AbortSignal.timeout(timeoutMs), parent);
  try {
    return await awaitWithContext(
      readConfined(path, guest, prefix, maxBytes, env, context),
      context,
    );
  } catch (error) {
    parent.abortSignal?.throwIfAborted();
    if (error instanceof Refused) return error.message;
    if (context.abortSignal?.aborted === true) {
      return `${path} could not be read from your machine within ${String(timeoutMs / 1000)} seconds.`;
    }
    return `${path} could not be read from your machine: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function readConfined(
  path: string,
  guest: string,
  prefix: string,
  maxBytes: number,
  env: ExecutionEnv,
  context: Context,
): Promise<GuestFile> {
  const refuse = (error: FileError | string): never => {
    throw new Refused(
      typeof error === "string" ? error : describe(path, prefix, error),
    );
  };
  const base = await env.canonicalPath(prefix, context);
  if (!base.ok) return refuse(base.error);
  const real = await env.canonicalPath(guest, context);
  if (!real.ok) return refuse(real.error);
  if (!within(base.value, real.value)) {
    return refuse(`${path} is not under ${prefix}.`);
  }
  const opened = await env.openBinaryReader(
    real.value,
    { noFollow: true },
    context,
  );
  if (!opened.ok) return refuse(opened.error);
  const reader = opened.value;
  try {
    const again = await env.canonicalPath(real.value, context);
    if (!again.ok) return refuse(again.error);
    if (again.value !== real.value) {
      return refuse(`${path} is not under ${prefix}.`);
    }
    const info = await reader.info(context);
    if (!info.ok) return refuse(info.error);
    if (info.value.kind !== "file") return refuse(`${path} is not a file.`);
    const tooLarge = `${path} is larger than ${String(maxBytes / 1024 / 1024)} MB.`;
    if (info.value.size > maxBytes) return refuse(tooLarge);
    const read = await reader.read(0, maxBytes + 1, context);
    if (!read.ok) return refuse(read.error);
    const bytes = read.value;
    if (bytes.byteLength > maxBytes) return refuse(tooLarge);
    return { realPath: real.value, bytes };
  } finally {
    void close(reader);
  }
}

async function close(reader: BinaryReader): Promise<void> {
  await reader
    .close(
      withAbortSignal(
        AbortSignal.timeout(TOOL_FILE_READ_TIMEOUT_MS),
        BACKGROUND_CONTEXT,
      ),
    )
    .catch(() => undefined);
}

function describe(path: string, prefix: string, error: FileError): string {
  switch (error.code) {
    case "not_found":
    case "not_directory":
      return `${path} does not exist.`;
    case "permission_denied":
      return `${path} cannot be read: permission denied.`;
    case "is_directory":
      return `${path} is not a file.`;
    case "invalid":
      return error.message.includes("symbolic link")
        ? `${path} is not under ${prefix}.`
        : `${path} is not a file.`;
    case "aborted":
      throw error;
    case "not_supported":
    case "unknown":
      if (!fromGuestFileSystem(error)) throw error;
      return `${path} cannot be read: ${error.message}`;
  }
}

function fromGuestFileSystem(error: FileError): boolean {
  const cause = error.cause;
  if (cause instanceof RemoteError) {
    return !isConnectionLost(cause) && /^E[A-Z]+$/.test(cause.code);
  }
  return (
    cause instanceof Error &&
    "code" in cause &&
    typeof cause.code === "string" &&
    /^E[A-Z]+$/.test(cause.code)
  );
}

function within(base: string, path: string): boolean {
  const inside = posix.relative(base, path);
  return inside !== "" && inside !== ".." && !inside.startsWith("../");
}
