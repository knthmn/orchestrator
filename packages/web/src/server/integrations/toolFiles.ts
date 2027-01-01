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
import {
  AGENT_WORK_PATH,
  MACHINE_START_TIMEOUT_MS,
} from "@/server/machines/Runner";

export const TOOL_FILE_MAX_BYTES = 5 * 1024 * 1024;
export const TOOL_FILE_READ_TIMEOUT_MS = 30_000;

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
  const context = withAbortSignal(AbortSignal.timeout(timeoutMs), parent);
  try {
    const reached = await awaitWithContext(
      env.canonicalPath("/", context),
      context,
    );
    if (reached.ok) return undefined;
    throw reached.error;
  } catch (error) {
    if (parent.abortSignal?.aborted) return "The file request was cancelled.";
    if (context.abortSignal?.aborted === true) {
      return `Your machine was not ready within ${String(timeoutMs / 1000)} seconds. Its files were not read. If all machine slots are busy, arrange a handoff by message and retry later.`;
    }
    return `Your machine could not be reached, so its files could not be read: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function readToolFile(
  path: string,
  env: ExecutionEnv,
  timeoutMs = TOOL_FILE_READ_TIMEOUT_MS,
  parent: Context = BACKGROUND_CONTEXT,
): Promise<ToolFile | string> {
  const guest = posix.normalize(path.trim());
  const prefix = FOLDERS.find((folder) => guest.startsWith(`${folder}/`));
  if (prefix === undefined) {
    return `${path} is not under ${AGENT_WORK_PATH} or ${ATTACHMENTS_GUEST_PATH}.`;
  }
  const context = withAbortSignal(AbortSignal.timeout(timeoutMs), parent);
  try {
    return await awaitWithContext(
      readConfined(path, guest, prefix, env, context),
      context,
    );
  } catch (error) {
    if (error instanceof Refused) return error.message;
    if (parent.abortSignal?.aborted) return "The file request was cancelled.";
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
  env: ExecutionEnv,
  context: Context,
): Promise<ToolFile> {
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
    const tooLarge = `${path} is larger than ${String(TOOL_FILE_MAX_BYTES / 1024 / 1024)} MB.`;
    if (info.value.size > TOOL_FILE_MAX_BYTES) return refuse(tooLarge);
    const read = await reader.read(0, TOOL_FILE_MAX_BYTES + 1, context);
    if (!read.ok) return refuse(read.error);
    const bytes = read.value;
    if (bytes.byteLength > TOOL_FILE_MAX_BYTES) return refuse(tooLarge);
    const signature = SIGNATURES.find((item) =>
      item.matches(bytes.subarray(0, 12)),
    );
    if (signature === undefined) {
      return refuse(`${path} is not a PNG, JPEG, GIF or WebP image.`);
    }
    return {
      name: `${posix.parse(real.value).name || "image"}.${signature.extension}`,
      type: signature.type,
      bytes,
    };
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
