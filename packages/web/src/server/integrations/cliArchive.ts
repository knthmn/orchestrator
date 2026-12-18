import { gunzipSync } from "node:zlib";

import { err, ok, type Result } from "neverthrow";

import type { MachineArch } from "@/server/machines/images";

const BLOCK = 512;
const ELF_MACHINE: Record<MachineArch, number> = { x64: 62, arm64: 183 };
const PT_INTERP = 3;
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;

export function isSafeMemberPath(path: string): boolean {
  return (
    path !== "" &&
    !path.startsWith("/") &&
    !path.includes("\0") &&
    !path.includes("\\") &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}

function field(header: Buffer, start: number, length: number): string {
  const raw = header.subarray(start, start + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? raw.length : end).toString("utf8");
}

function octal(header: Buffer, start: number, length: number): number {
  const text = field(header, start, length).trim();
  if (text === "") return 0;
  return /^[0-7]+$/.test(text) ? Number.parseInt(text, 8) : Number.NaN;
}

function paxPath(data: Buffer): string | undefined {
  let offset = 0;
  let path: string | undefined;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(
      data.subarray(offset, space).toString("utf8"),
      10,
    );
    if (!Number.isInteger(length) || length <= 0) break;
    const record = data
      .subarray(space + 1, offset + length - 1)
      .toString("utf8");
    const equals = record.indexOf("=");
    if (equals !== -1 && record.slice(0, equals) === "path") {
      path = record.slice(equals + 1);
    }
    offset += length;
  }
  return path;
}

function normalizeMember(name: string): string {
  return name.replace(/^\.\//, "").replace(/\/+$/, "");
}

export function extractTarGzMember(
  archive: Uint8Array,
  member: string,
): Result<Buffer, string> {
  let tar: Buffer;
  try {
    tar = gunzipSync(archive, { maxOutputLength: MAX_UNPACKED_BYTES });
  } catch {
    return err("the archive is not a readable .tar.gz file");
  }
  let offset = 0;
  let longName: string | undefined;
  let paxName: string | undefined;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] ?? 0);
    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    if (!Number.isSafeInteger(size) || dataEnd > tar.length) {
      return err("the archive is truncated");
    }
    const data = tar.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "L") {
      longName = field(data, 0, data.length);
      continue;
    }
    if (type === "x") {
      paxName = paxPath(data);
      continue;
    }
    if (type === "g") continue;
    const prefix = field(header, 345, 155);
    const shortName = field(header, 0, 100);
    const name = normalizeMember(
      paxName ??
        longName ??
        (prefix === "" ? shortName : `${prefix}/${shortName}`),
    );
    longName = undefined;
    paxName = undefined;
    if (name !== member) continue;
    if (type !== "0" && type !== "\0") {
      return err(`${member} in the archive is not a regular file`);
    }
    return ok(Buffer.from(data));
  }
  return err(`the archive has no ${member}`);
}

const ET_EXEC = 2;
const ET_DYN = 3;
const PT_LOAD = 1;
const PT_DYNAMIC = 2;
const DT_NULL = 0n;
const DT_NEEDED = 1n;
const PROGRAM_HEADER_BYTES = 56;
const DYNAMIC_ENTRY_BYTES = 16;

type Segment = {
  type: number;
  flags: number;
  offset: number;
  address: bigint;
  fileSize: number;
  memorySize: bigint;
};

const PF_X = 1;

function segments(view: Buffer): Segment[] | undefined {
  const headerOffset = view.readBigUInt64LE(32);
  const entrySize = view.readUInt16LE(54);
  const count = view.readUInt16LE(56);
  if (
    count === 0 ||
    entrySize < PROGRAM_HEADER_BYTES ||
    headerOffset + BigInt(entrySize * count) > BigInt(view.length)
  ) {
    return undefined;
  }
  const list: Segment[] = [];
  for (let index = 0; index < count; index++) {
    const at = Number(headerOffset) + index * entrySize;
    const offset = view.readBigUInt64LE(at + 8);
    const fileSize = view.readBigUInt64LE(at + 32);
    if (offset + fileSize > BigInt(view.length)) return undefined;
    list.push({
      type: view.readUInt32LE(at),
      flags: view.readUInt32LE(at + 4),
      offset: Number(offset),
      address: view.readBigUInt64LE(at + 16),
      fileSize: Number(fileSize),
      memorySize: view.readBigUInt64LE(at + 40),
    });
  }
  return list;
}

function needsLibraries(view: Buffer, dynamic: Segment): boolean | undefined {
  const end = dynamic.offset + dynamic.fileSize;
  for (
    let at = dynamic.offset;
    at + DYNAMIC_ENTRY_BYTES <= end;
    at += DYNAMIC_ENTRY_BYTES
  ) {
    const tag = view.readBigInt64LE(at);
    if (tag === DT_NULL) return false;
    if (tag === DT_NEEDED) return true;
  }
  return false;
}

export function checkStaticElf(
  binary: Uint8Array,
  arch: MachineArch,
): Result<void, string> {
  const view = Buffer.from(binary.buffer, binary.byteOffset, binary.length);
  if (
    view.length < 64 ||
    view.readUInt32BE(0) !== 0x7f454c46 ||
    view[4] !== 2 ||
    view[5] !== 1
  ) {
    return err("it is not a 64-bit little-endian ELF executable");
  }
  const type = view.readUInt16LE(16);
  const entry = view.readBigUInt64LE(24);
  if ((type !== ET_EXEC && type !== ET_DYN) || entry === 0n) {
    return err("it is not an ELF executable");
  }
  if (view.readUInt16LE(18) !== ELF_MACHINE[arch]) {
    return err(`it is not built for ${arch}`);
  }
  const list = segments(view);
  const loads = list?.filter(
    (segment) =>
      segment.type === PT_LOAD &&
      BigInt(segment.fileSize) <= segment.memorySize,
  );
  if (
    list === undefined ||
    loads === undefined ||
    loads.length !==
      list.filter((segment) => segment.type === PT_LOAD).length ||
    !loads.some(
      (segment) =>
        (segment.flags & PF_X) !== 0 &&
        entry >= segment.address &&
        entry < segment.address + BigInt(segment.fileSize),
    )
  ) {
    return err("its program headers are invalid");
  }
  if (list.some((segment) => segment.type === PT_INTERP)) {
    return err("it is not statically linked");
  }
  for (const segment of list.filter((item) => item.type === PT_DYNAMIC)) {
    const needs = needsLibraries(view, segment);
    if (needs === undefined) return err("its program headers are invalid");
    if (needs) return err("it is not statically linked");
  }
  return ok(undefined);
}
