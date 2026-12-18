import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import type { MachineArch } from "@/server/machines/images";

const MACHINES: Record<MachineArch, number> = { x64: 62, arm64: 183 };

export function fakeElf(
  arch: MachineArch,
  options: {
    kind?: "static" | "interpreter" | "library";
    marker?: string;
  } = {},
): Buffer {
  const kind = options.kind ?? "static";
  const headerSize = 64;
  const entrySize = 56;
  const count = 2;
  const dynamicOffset = headerSize + entrySize * count;
  const dynamic = Buffer.alloc(32);
  dynamic.writeBigInt64LE(kind === "library" ? 1n : 0n, 0);
  const marker = Buffer.from(options.marker ?? "fixture");
  const elf = Buffer.concat([Buffer.alloc(dynamicOffset), dynamic, marker]);
  elf.writeUInt32BE(0x7f454c46, 0);
  elf[4] = 2;
  elf[5] = 1;
  elf[6] = 1;
  elf.writeUInt16LE(kind === "static" ? 2 : 3, 16);
  elf.writeUInt16LE(MACHINES[arch], 18);
  elf.writeBigUInt64LE(0x400040n, 24);
  elf.writeBigUInt64LE(BigInt(headerSize), 32);
  elf.writeUInt16LE(headerSize, 52);
  elf.writeUInt16LE(entrySize, 54);
  elf.writeUInt16LE(count, 56);
  elf.writeUInt32LE(1, headerSize);
  elf.writeUInt32LE(5, headerSize + 4);
  elf.writeBigUInt64LE(0x400000n, headerSize + 16);
  elf.writeBigUInt64LE(BigInt(elf.length), headerSize + 32);
  elf.writeBigUInt64LE(BigInt(elf.length), headerSize + 40);
  const second = headerSize + entrySize;
  elf.writeUInt32LE(kind === "interpreter" ? 3 : 2, second);
  elf.writeBigUInt64LE(BigInt(dynamicOffset), second + 8);
  elf.writeBigUInt64LE(BigInt(dynamic.length), second + 32);
  return elf;
}

type TarEntry = {
  name: string;
  data?: Buffer;
  type?: "0" | "2" | "5";
  linkName?: string;
  size?: string;
};

function header(name: string, size: string, type: string, linkName = "") {
  const block = Buffer.alloc(512);
  block.write(name, 0, 100, "utf8");
  block.write("0000755\0", 100);
  block.write("0000000\0", 108);
  block.write("0000000\0", 116);
  block.write(size, 124);
  block.write("00000000000\0", 136);
  block.write("        ", 148);
  block.write(type, 156);
  block.write(linkName, 157, 100, "utf8");
  block.write("ustar\0", 257);
  block.write("00", 263);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}

export function tarGz(entries: readonly TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const data = entry.data ?? Buffer.alloc(0);
    parts.push(
      header(
        entry.name,
        entry.size ?? `${data.length.toString(8).padStart(11, "0")}\0`,
        entry.type ?? "0",
        entry.linkName,
      ),
    );
    parts.push(data);
    const padding = (512 - (data.length % 512)) % 512;
    parts.push(Buffer.alloc(padding));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

export function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
