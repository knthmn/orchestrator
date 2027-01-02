import { describe, expect, it } from "vite-plus/test";

import {
  killedForMemory,
  qemuWrapperScript,
  writtenPaths,
} from "@/server/machines/gondolinDriver";

describe("qemuWrapperScript", () => {
  it("starts QEMU in its own session with the work disk on PCI and microvm", () => {
    const script = qemuWrapperScript(
      "qemu-system-x86_64",
      "/data/owners/a,b/it's/work.img",
    );
    expect(script).toContain("POSIX::setsid();");
    expect(script).toContain(
      'open(my $score, ">", "/proc/self/oom_score_adj")) { print $score "1000";',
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

describe("killedForMemory", () => {
  const killed = { signal: "SIGKILL", requested: false } as const;
  const kills = (count: number | undefined) => () => Promise.resolve(count);

  it("needs an unrequested SIGKILL and a higher kill count", async () => {
    expect(await killedForMemory(killed, 1, kills(2))).toBe(true);
    expect(await killedForMemory(killed, 1, kills(1))).toBe(false);
    expect(
      await killedForMemory({ ...killed, requested: true }, 1, kills(2)),
    ).toBe(false);
    expect(
      await killedForMemory({ ...killed, signal: "SIGTERM" }, 1, kills(2)),
    ).toBe(false);
  });

  it("does not guess when a count is unreadable", async () => {
    expect(await killedForMemory(killed, undefined, kills(2))).toBe(false);
    expect(await killedForMemory(killed, 1, kills(undefined))).toBe(false);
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
