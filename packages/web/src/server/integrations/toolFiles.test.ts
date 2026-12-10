import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { readToolFile, TOOL_FILE_MAX_BYTES } from "./toolFiles";

describe("readToolFile", () => {
  const root = mkdtempSync(join(tmpdir(), "tool-files-"));
  const folders = { work: join(root, "work"), attachments: join(root, "att") };
  mkdirSync(folders.work, { recursive: true });
  mkdirSync(join(folders.attachments, "a1"), { recursive: true });
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  writeFileSync(join(folders.work, "a.png"), png);
  writeFileSync(join(folders.attachments, "a1", "photo.jpg"), jpeg);
  writeFileSync(join(root, "secret.png"), png);
  symlinkSync(join(root, "secret.png"), join(folders.work, "link.png"));
  symlinkSync(join(folders.work, "a.png"), join(folders.work, "inside.png"));
  writeFileSync(
    join(folders.work, "big.png"),
    new Uint8Array(TOOL_FILE_MAX_BYTES + 1)
      .fill(1)
      .map((byte, index) => (index < png.length ? (png[index] ?? byte) : byte)),
  );

  it("reads images in /work and /attachments and names their type", async () => {
    expect(await readToolFile("/work/a.png", folders)).toMatchObject({
      name: "a.png",
      type: "image/png",
    });
    writeFileSync(join(folders.work, "named.gif"), png);
    expect(await readToolFile("/work/named.gif", folders)).toMatchObject({
      name: "named.png",
      type: "image/png",
    });
    expect(
      await readToolFile("/attachments/a1/photo.jpg", folders),
    ).toMatchObject({ name: "photo.jpg", type: "image/jpeg" });
    expect(await readToolFile("/work/inside.png", folders)).toMatchObject({
      type: "image/png",
    });
  });

  it("checks the file it opened, so a folder swapped for a link is refused", async () => {
    mkdirSync(join(root, "outside"), { recursive: true });
    writeFileSync(join(root, "outside", "a.png"), png);
    symlinkSync(join(root, "outside"), join(folders.work, "swapped"));
    expect(await readToolFile("/work/swapped/a.png", folders)).toBe(
      "/work/swapped/a.png is not under /work.",
    );
  });

  it("refuses paths that leave the folders, missing files and large files", async () => {
    expect(await readToolFile("/work/link.png", folders)).toBe(
      "/work/link.png is not under /work.",
    );
    expect(await readToolFile("/work/../secret.png", folders)).toContain(
      "is not under /work or /attachments",
    );
    expect(await readToolFile("work/a.png", folders)).toContain(
      "is not under /work or /attachments",
    );
    expect(await readToolFile("/work", folders)).toContain(
      "is not under /work or /attachments",
    );
    expect(await readToolFile("/work/nope.png", folders)).toBe(
      "/work/nope.png does not exist.",
    );
    expect(await readToolFile("/attachments/a1", folders)).toBe(
      "/attachments/a1 is not a file.",
    );
    expect(await readToolFile("/work/big.png", folders)).toBe(
      "/work/big.png is larger than 5 MB.",
    );
  });
});
