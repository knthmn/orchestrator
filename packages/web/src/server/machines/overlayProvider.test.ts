// @vitest-environment node
import {
  constants as fsConstants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";

import * as gondolin from "@earendil-works/gondolin";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { writtenPaths } from "./gondolinDriver.ts";
import { createOverlayProvider } from "./overlayProvider.ts";
import type { OverlayLayer } from "./Runner.ts";

type Provider = ReturnType<typeof createOverlayProvider>;

const EROFS = { errno: constants.errno.EROFS };
const EPERM = { errno: constants.errno.EPERM };

describe("createOverlayProvider", () => {
  let root: string;
  let own: string;
  let parent: string;
  let top: string;
  let outside: string;
  let layers: OverlayLayer[];
  let writes: [string, string][];
  let rewriting: Set<string>;
  let provider: Provider;

  const file = (dir: string, path: string, content: string) => {
    const target = join(dir, path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content);
  };

  const read = async (path: string) => {
    const handle = await provider.open(path, "r");
    try {
      return String(await handle.readFile({ encoding: "utf8" }));
    } finally {
      await handle.close();
    }
  };

  const write = async (path: string, content: string) => {
    const handle = await provider.open(path, "w");
    try {
      await handle.writeFile(content);
    } finally {
      await handle.close();
    }
  };

  const names = async (path = "/") =>
    ((await provider.readdir(path)) as string[]).toSorted();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "overlay-"));
    own = join(root, "own");
    parent = join(root, "parent");
    top = join(root, "top");
    outside = join(root, "outside");
    for (const dir of [own, parent, top, outside]) mkdirSync(dir);
    file(own, "mine/SKILL.md", "own mine");
    file(own, "shared/SKILL.md", "own shared");
    file(parent, "shared/SKILL.md", "parent shared");
    file(parent, "deploy/SKILL.md", "parent deploy");
    file(parent, "deploy/notes/a.md", "a");
    file(top, "deploy/SKILL.md", "top deploy");
    file(top, "org/SKILL.md", "top org");
    file(top, "loose.txt", "loose");
    file(outside, "secret.txt", "secret");
    layers = [
      { id: "own", hostPath: own, writable: true },
      { id: "parent", hostPath: parent, writable: false },
      { id: "top", hostPath: top, writable: false },
    ];
    writes = [];
    rewriting = new Set();
    provider = createOverlayProvider(
      gondolin,
      {
        layers: () => layers,
        onWrite: (layerId, path) => {
          writes.push([layerId, path]);
        },
        rewriting: (layerId, name) => rewriting.has(`${layerId}/${name}`),
      },
      writtenPaths,
    );
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("lists the folders of all layers once, nearest first", async () => {
    expect(await names()).toEqual(["deploy", "mine", "org", "shared"]);
    expect(await read("/shared/SKILL.md")).toBe("own shared");
    expect(await read("/deploy/SKILL.md")).toBe("parent deploy");
    expect(await read("/org/SKILL.md")).toBe("top org");
    expect(await names("/deploy")).toEqual(["SKILL.md", "notes"]);
  });

  it("hides loose files and symbolic links of inherited layers", async () => {
    symlinkSync(outside, join(parent, "linked"));
    expect(await names()).not.toContain("loose.txt");
    expect(await names()).not.toContain("linked");
    await expect(provider.stat("/linked/secret.txt")).rejects.toThrow();
  });

  it("writes in the own layer and reports each write", async () => {
    await provider.mkdir("/new");
    await write("/new/SKILL.md", "new");
    await write("/mine/SKILL.md", "changed");
    await provider.rename("/mine", "/renamed");

    expect(readFileSync(join(own, "new/SKILL.md"), "utf8")).toBe("new");
    expect(readFileSync(join(own, "renamed/SKILL.md"), "utf8")).toBe("changed");
    expect(writes).toEqual(
      expect.arrayContaining([
        ["own", "/new"],
        ["own", "/new/SKILL.md"],
        ["own", "/mine/SKILL.md"],
        ["own", "/mine"],
        ["own", "/renamed"],
      ]),
    );
  });

  it("refuses every change to an inherited skill with EROFS", async () => {
    const attempts: [string, () => Promise<unknown>][] = [
      ["write", () => write("/deploy/SKILL.md", "x")],
      ["append", () => provider.open("/deploy/SKILL.md", "a")],
      ["read-write", () => provider.open("/deploy/SKILL.md", "r+")],
      ["create file", () => write("/deploy/new.md", "x")],
      ["mkdir inside", () => provider.mkdir("/deploy/sub")],
      ["rmdir", () => provider.rmdir("/deploy/notes")],
      ["unlink", () => provider.unlink("/deploy/notes/a.md")],
      ["rename inside", () => provider.rename("/deploy/SKILL.md", "/deploy/x")],
      ["rename out", () => provider.rename("/deploy", "/stolen")],
      ["rename in", () => provider.rename("/mine/SKILL.md", "/deploy/x.md")],
      ["link out", () => provider.link("/deploy/SKILL.md", "/mine/link.md")],
      ["link in", () => provider.link("/mine/SKILL.md", "/deploy/link.md")],
      ["chmod", () => provider.chmod("/deploy/SKILL.md", 0o777)],
      ["rename top", () => provider.rename("/org", "/mine/org")],
    ];
    for (const [label, attempt] of attempts) {
      await expect(attempt(), label).rejects.toMatchObject(EROFS);
    }
    expect(readFileSync(join(parent, "deploy/SKILL.md"), "utf8")).toBe(
      "parent deploy",
    );
    expect(existsSync(join(parent, "deploy/notes/a.md"))).toBe(true);
    expect(existsSync(join(top, "org/SKILL.md"))).toBe(true);
    expect(writes).toEqual([]);
  });

  it("refuses to create or rename onto an inherited name", async () => {
    await expect(provider.mkdir("/org")).rejects.toMatchObject(EROFS);
    await expect(write("/org", "x")).rejects.toMatchObject(EROFS);
    await expect(provider.rename("/mine", "/deploy")).rejects.toMatchObject(
      EROFS,
    );
    expect(existsSync(join(own, "deploy"))).toBe(false);
    expect(existsSync(join(own, "mine"))).toBe(true);
  });

  it("refuses symbolic links in every layer", async () => {
    for (const path of ["/mine/link", "/new-link", "/deploy/link"]) {
      await expect(provider.symlink(outside, path)).rejects.toMatchObject(
        EPERM,
      );
    }
    expect(existsSync(join(own, "mine/link"))).toBe(false);
  });

  it("keeps every path inside the folder it resolves to", async () => {
    await expect(read("/../outside/secret.txt")).rejects.toThrow();
    await expect(read("/mine/../../outside/secret.txt")).rejects.toThrow();
    await expect(read("../../outside/secret.txt")).rejects.toThrow();
    await expect(read("/deploy/../../outside/secret.txt")).rejects.toThrow();
    await write("/mine/../../../escape.txt", "x");
    expect(existsSync(join(root, "escape.txt"))).toBe(false);
    expect(existsSync(join(own, "escape.txt"))).toBe(true);
    await expect(
      write("/deploy/../../org/SKILL.md", "x"),
    ).rejects.toMatchObject(EROFS);
  });

  it("does not follow a symbolic link that the host put in the own layer", async () => {
    symlinkSync(outside, join(own, "linked"));
    await expect(read("/linked/secret.txt")).rejects.toThrow();
    await expect(write("/linked/new.txt", "x")).rejects.toThrow();
    expect(existsSync(join(outside, "new.txt"))).toBe(false);
  });

  it("refuses changes to the mount itself", async () => {
    await expect(provider.rmdir("/")).rejects.toMatchObject(EPERM);
    await expect(provider.mkdir("/")).rejects.toMatchObject(EPERM);
    await expect(provider.rename("/", "/x")).rejects.toMatchObject(EPERM);
  });

  it("applies new layers at the next operation", async () => {
    layers = [{ id: "parent", hostPath: parent, writable: true }];
    expect(await names()).toEqual(["deploy", "shared"]);
    await write("/deploy/SKILL.md", "changed");
    expect(readFileSync(join(parent, "deploy/SKILL.md"), "utf8")).toBe(
      "changed",
    );
    expect(writes).toContainEqual(["parent", "/deploy/SKILL.md"]);
  });

  it("is read-only when the first layer is not writable", async () => {
    layers = [{ id: "top", hostPath: top, writable: false }];
    await expect(provider.mkdir("/new")).rejects.toMatchObject(EROFS);
    await expect(write("/org/SKILL.md", "x")).rejects.toMatchObject(EROFS);
    expect(await read("/org/SKILL.md")).toBe("top org");
  });

  it("creates the first skill in an empty own layer", async () => {
    rmSync(own, { recursive: true });
    mkdirSync(own);
    expect(await names()).toEqual(["deploy", "org", "shared"]);
    await provider.mkdir("/first");
    await write("/first/SKILL.md", "first");
    expect(readFileSync(join(own, "first/SKILL.md"), "utf8")).toBe("first");
    expect(writes).toContainEqual(["own", "/first/SKILL.md"]);
  });

  it("refuses writes through a handle after its layer stops being writable", async () => {
    const handle = await provider.open("/mine/SKILL.md", "r+");
    writes = [];
    layers = [
      { id: "parent", hostPath: parent, writable: true },
      { id: "own", hostPath: own, writable: false },
    ];
    await expect(handle.write(Buffer.from("x"), 0, 1, 0)).rejects.toMatchObject(
      EROFS,
    );
    await expect(handle.truncate(0)).rejects.toMatchObject(EROFS);
    await handle.close();
    expect(readFileSync(join(own, "mine/SKILL.md"), "utf8")).toBe("own mine");
    expect(writes).toEqual([]);
  });

  it("refuses a new folder with the name of an inherited skill that the server is rewriting", async () => {
    rmSync(join(top, "org"), { recursive: true });
    rewriting.add("top/org");
    await expect(provider.mkdir("/org")).rejects.toMatchObject(EROFS);
    rewriting.clear();
    await provider.mkdir("/org");
    expect(existsSync(join(own, "org"))).toBe(true);
  });

  it("says that inherited files are not writable", async () => {
    await expect(
      provider.access("/deploy/SKILL.md", fsConstants.W_OK),
    ).rejects.toMatchObject(EROFS);
    await provider.access("/deploy/SKILL.md", fsConstants.R_OK);
    await provider.access("/mine/SKILL.md", fsConstants.W_OK);
  });

  it("does not let a loose file in the own layer hide an inherited skill", async () => {
    file(own, "org", "loose");
    expect(await names()).toEqual(["deploy", "mine", "org", "shared"]);
    expect(await read("/org/SKILL.md")).toBe("top org");
    await expect(provider.unlink("/org")).rejects.toMatchObject(EROFS);
  });

  it("keeps an own skill that the server is rewriting in front of an inherited one", async () => {
    rmSync(join(own, "shared"), { recursive: true });
    rewriting.add("own/shared");
    await expect(read("/shared/SKILL.md")).rejects.toThrow();
    expect(await names()).not.toContain("shared");
    rewriting.clear();
    expect(await read("/shared/SKILL.md")).toBe("parent shared");
  });

  it("denies a handle opened before its ancestor left the tree", async () => {
    const handle = await provider.open("/deploy/SKILL.md", "r");
    layers = layers.filter((layer) => layer.id !== "parent");
    try {
      await expect(handle.readFile({ encoding: "utf8" })).rejects.toMatchObject(
        { errno: constants.errno.EACCES },
      );
    } finally {
      await handle.close();
    }
  });
  it("lists entries with their types", async () => {
    const entries = (await provider.readdir("/", {
      withFileTypes: true,
    })) as { name: string; isDirectory: () => boolean }[];
    expect(
      entries
        .map((item) => [item.name, item.isDirectory()] as const)
        .toSorted(([a], [b]) => a.localeCompare(b)),
    ).toEqual([
      ["deploy", true],
      ["mine", true],
      ["org", true],
      ["shared", true],
    ]);
  });
});
