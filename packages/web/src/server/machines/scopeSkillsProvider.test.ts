import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as gondolin from "@earendil-works/gondolin";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { writtenPaths } from "./gondolinDriver.ts";
import type { ScopeSkillsView } from "./Runner.ts";
import { createScopeSkillsProvider } from "./scopeSkillsProvider.ts";

describe("scope skills provider", () => {
  const root = mkdtempSync(join(tmpdir(), "scope-skills-"));
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("discovers scopes dynamically, hides inherited folders and revokes existing handles", async () => {
    const own = join(root, "own");
    const parent = join(root, "parent");
    mkdirSync(join(own, "local"), { recursive: true });
    mkdirSync(join(parent, "inherited"), { recursive: true });
    writeFileSync(join(own, "local", "SKILL.md"), "local");
    writeFileSync(join(parent, "inherited", "SKILL.md"), "parent");
    let scopes: ScopeSkillsView[] = [];
    const writes: string[] = [];
    const provider = createScopeSkillsProvider(
      gondolin,
      {
        scopes: () => Promise.resolve(scopes),
        onWrite: (id, path) => writes.push(`${id}:${path}`),
      },
      writtenPaths,
    );
    expect(await provider.readdir("/")).toEqual([]);
    scopes = [
      {
        slug: "project",
        layers: [
          { id: "own", hostPath: own, writable: true },
          { id: "parent", hostPath: parent, writable: false },
        ],
      },
    ];
    expect(await provider.readdir("/")).toEqual(["project"]);
    expect(await provider.readdir("/project")).toEqual(["skills"]);
    expect(await provider.readdir("/project/skills")).toEqual(["local"]);
    await expect(
      provider.mkdir("/project/skills/inherited"),
    ).rejects.toMatchObject({ code: "EROFS" });
    await expect(
      provider.open("/project/skills/inherited/SKILL.md", "r"),
    ).rejects.toMatchObject({ code: "EROFS" });
    await expect(provider.mkdir("/unknown")).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      provider.rename("/project/skills", "/renamed"),
    ).rejects.toBeDefined();
    const handle = await provider.open("/project/skills/local/SKILL.md", "r+");
    await handle.writeFile("changed");
    expect(writes).toContain("own:/local/SKILL.md");
    scopes = [];
    await expect(handle.writeFile("forbidden")).rejects.toMatchObject({
      code: "EACCES",
    });
    await expect(handle.readFile()).rejects.toMatchObject({ code: "EACCES" });
    await expect(provider.readdir("/project/skills")).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(() => {
      handle.writeFileSync("forbidden");
    }).toThrow();
    await handle.close();
  });
});
