import { describe, expect, it } from "vite-plus/test";

import {
  qemuWrapperScript,
  writtenPaths,
} from "@/server/machines/gondolinDriver";

describe("qemuWrapperScript", () => {
  it("only starts QEMU in its own session without a work disk", () => {
    const script = qemuWrapperScript("qemu-system-x86_64");
    expect(script).toContain("POSIX::setsid();");
    expect(script).not.toContain("-drive");
  });

  it("attaches the work disk with a serial on PCI and microvm", () => {
    const script = qemuWrapperScript(
      "qemu-system-x86_64",
      "/data/owners/a,b/it's/work.img",
    );
    expect(script).toContain(
      "my $drive = 'file=/data/owners/a,,b/it\\'s/work.img,format=raw,if=none,id=work,cache=writeback,discard=unmap';",
    );
    expect(script).toContain(
      '(grep { /^microvm(?:,|$)/ } @ARGV) ? "virtio-blk-device" : "virtio-blk-pci"',
    );
    expect(script).toContain('"$device,drive=work,serial=agent-work"');
  });
});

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
