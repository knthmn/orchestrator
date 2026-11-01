import { describe, expect, it } from "vite-plus/test";

import { writtenPaths } from "@/server/machines/gondolinDriver";

describe("writtenPaths", () => {
  it("returns the paths of write operations", () => {
    expect(writtenPaths({ op: "write", path: "/a/SKILL.md" })).toEqual([
      "/a/SKILL.md",
    ]);
    expect(
      writtenPaths({ op: "rename", oldPath: "/a", newPath: "/b" }),
    ).toEqual(["/a", "/b"]);
    expect(writtenPaths({ op: "rmdir", path: "/a" })).toEqual(["/a"]);
  });

  it("returns the path of an open for writing", () => {
    expect(writtenPaths({ op: "open", path: "/a/x", flags: "w" })).toEqual([
      "/a/x",
    ]);
    expect(writtenPaths({ op: "open", path: "/a/x", flags: "r" })).toEqual([]);
  });

  it("ignores reads", () => {
    expect(writtenPaths({ op: "read", path: "/a/SKILL.md" })).toEqual([]);
    expect(writtenPaths({ op: "readdir", path: "/" })).toEqual([]);
    expect(writtenPaths({ op: "release", path: "/a/SKILL.md" })).toEqual([]);
  });
});
