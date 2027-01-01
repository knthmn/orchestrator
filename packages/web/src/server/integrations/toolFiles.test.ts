import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import { type ExecutionEnv, FileError } from "@earendil-works/pi-durable/env";
import {
  Connection,
  RemoteError,
  RemoteExecutionEnv,
} from "@earendil-works/pi-env";
import { describe, expect, it } from "vite-plus/test";

import { testGuestEnv } from "@/server/machines/testGuestEnv";

import { reachMachine, readToolFile, TOOL_FILE_MAX_BYTES } from "./toolFiles";

describe("readToolFile", () => {
  const root = mkdtempSync(join(tmpdir(), "tool-files-"));
  const guest = join(root, "guest");
  const work = join(guest, "work");
  const attachments = join(guest, "attachments");
  mkdirSync(work, { recursive: true });
  mkdirSync(join(attachments, "a1"), { recursive: true });
  const env = testGuestEnv(guest);
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  writeFileSync(join(work, "a.png"), png);
  writeFileSync(join(attachments, "a1", "photo.jpg"), jpeg);
  writeFileSync(join(guest, "secret.png"), png);
  symlinkSync(join(guest, "secret.png"), join(work, "link.png"));
  symlinkSync(join(work, "a.png"), join(work, "inside.png"));
  writeFileSync(
    join(work, "big.png"),
    new Uint8Array(TOOL_FILE_MAX_BYTES + 1)
      .fill(1)
      .map((byte, index) => (index < png.length ? (png[index] ?? byte) : byte)),
  );

  it("reads images in /work and /attachments through the machine and names their type", async () => {
    expect(await readToolFile("/work/a.png", env)).toMatchObject({
      name: "a.png",
      type: "image/png",
      bytes: png,
    });
    writeFileSync(join(work, "named.gif"), png);
    expect(await readToolFile("/work/named.gif", env)).toMatchObject({
      name: "named.png",
      type: "image/png",
    });
    expect(await readToolFile("/attachments/a1/photo.jpg", env)).toMatchObject({
      name: "photo.jpg",
      type: "image/jpeg",
    });
    expect(await readToolFile("/work/inside.png", env)).toMatchObject({
      type: "image/png",
    });
  });

  it("refuses a folder swapped for a link out of the folder", async () => {
    mkdirSync(join(guest, "outside"), { recursive: true });
    writeFileSync(join(guest, "outside", "a.png"), png);
    symlinkSync(join(guest, "outside"), join(work, "swapped"));
    expect(await readToolFile("/work/swapped/a.png", env)).toBe(
      "/work/swapped/a.png is not under /work.",
    );
  });

  it("refuses paths that leave the folders, missing, unreadable, non-file, large and non-image files", async () => {
    expect(await readToolFile("/work/link.png", env)).toBe(
      "/work/link.png is not under /work.",
    );
    expect(await readToolFile("/work/../secret.png", env)).toContain(
      "is not under /work or /attachments",
    );
    expect(await readToolFile("work/a.png", env)).toContain(
      "is not under /work or /attachments",
    );
    expect(await readToolFile("/work", env)).toContain(
      "is not under /work or /attachments",
    );
    expect(await readToolFile("/work/nope.png", env)).toBe(
      "/work/nope.png does not exist.",
    );
    expect(await readToolFile("/attachments/a1", env)).toBe(
      "/attachments/a1 is not a file.",
    );
    expect(await readToolFile("/work/big.png", env)).toBe(
      "/work/big.png is larger than 5 MB.",
    );
    writeFileSync(join(work, "notes.txt"), "not an image");
    expect(await readToolFile("/work/notes.txt", env)).toBe(
      "/work/notes.txt is not a PNG, JPEG, GIF or WebP image.",
    );
    if (process.getuid?.() !== 0) {
      writeFileSync(join(work, "locked.png"), png);
      chmodSync(join(work, "locked.png"), 0o000);
      expect(await readToolFile("/work/locked.png", env)).toBe(
        "/work/locked.png cannot be read: permission denied.",
      );
    }
  });

  it("fails when the machine cannot be reached or does not answer, without another source", async () => {
    const unreachable = new RemoteExecutionEnv({
      connection: new Connection({
        command: () => Promise.reject(new Error("connection refused")),
      }),
      id: "unreachable",
      cwd: "/work",
    });
    expect(await readToolFile("/work/a.png", unreachable)).toBe(
      "/work/a.png could not be read from your machine: connection refused",
    );
    const exited = new RemoteExecutionEnv({
      connection: new Connection({ command: ["false"] }),
      id: "exited",
      cwd: "/work",
    });
    expect(await readToolFile("/work/a.png", exited)).toMatch(
      /^\/work\/a\.png could not be read from your machine: pi-env exited/,
    );
    const lost = {
      canonicalPath: () =>
        Promise.resolve({
          ok: false,
          error: new FileError(
            "unknown",
            "pi-env connection lost",
            "/work",
            new RemoteError({
              code: "unknown",
              message: "pi-env connection lost",
              lost: true,
            }),
          ),
        }),
    } as unknown as ExecutionEnv;
    expect(await readToolFile("/work/a.png", lost)).toBe(
      "/work/a.png could not be read from your machine: pi-env connection lost",
    );
    const closed = {
      canonicalPath: () =>
        Promise.resolve({
          ok: false,
          error: new FileError(
            "unknown",
            "Connection closed",
            "/work",
            new RemoteError({ code: "unknown", message: "Connection closed" }),
          ),
        }),
    } as unknown as ExecutionEnv;
    expect(await readToolFile("/work/a.png", closed)).toBe(
      "/work/a.png could not be read from your machine: Connection closed",
    );
    const silent = {
      canonicalPath: () => new Promise(() => undefined),
    } as unknown as ExecutionEnv;
    expect(await readToolFile("/work/a.png", silent, 20)).toBe(
      "/work/a.png could not be read from your machine within 0.02 seconds.",
    );
  });

  it("names a file error that is not about the machine", async () => {
    symlinkSync("loop.png", join(work, "loop.png"));
    expect(await readToolFile("/work/loop.png", env)).toMatch(
      /^\/work\/loop\.png cannot be read: /,
    );
  });

  it("waits for the machine to start before reading files, within its own limit", async () => {
    expect(await reachMachine(env)).toBeUndefined();
    const unreachable = new RemoteExecutionEnv({
      connection: new Connection({
        command: () => Promise.reject(new Error("boot failed")),
      }),
      id: "unreachable",
      cwd: "/work",
    });
    expect(await reachMachine(unreachable)).toBe(
      "Your machine could not be reached, so its files could not be read: boot failed",
    );
    const silent = {
      canonicalPath: () => new Promise(() => undefined),
    } as unknown as ExecutionEnv;
    const request = withCancel(BACKGROUND_CONTEXT);
    const start = reachMachine(silent, 10_000, request.context);
    const read = readToolFile("/work/a.png", silent, 10_000, request.context);
    request.cancel();
    expect(await start).toBe("The file request was cancelled.");
    expect(await read).toBe("The file request was cancelled.");
    expect(await reachMachine(silent, 20)).toBe(
      "Your machine was not ready within 0.02 seconds. Its files were not read. If all machine slots are busy, arrange a handoff by message and retry later.",
    );
  });
});
