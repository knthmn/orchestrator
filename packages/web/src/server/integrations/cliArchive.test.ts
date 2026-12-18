import { describe, expect, it } from "vite-plus/test";

import {
  checkStaticElf,
  extractTarGzMember,
  isSafeMemberPath,
} from "./cliArchive";
import { ghCli, glabCli, ntnCli } from "./clis";
import { fakeElf, tarGz } from "./cliTestFixtures";

describe("integration client archives", () => {
  it("extracts only the named regular file", () => {
    const binary = fakeElf("x64");
    const archive = tarGz([
      { name: "tool/", type: "5" },
      { name: "tool/README.md", data: Buffer.from("readme") },
      { name: "tool/bin/tool", data: binary },
    ]);

    expect(
      extractTarGzMember(archive, "tool/bin/tool")._unsafeUnwrap(),
    ).toEqual(binary);
    expect(
      extractTarGzMember(archive, "tool/bin/other")._unsafeUnwrapErr(),
    ).toBe("the archive has no tool/bin/other");
  });

  it("refuses links, folders and unreadable archives", () => {
    const archive = tarGz([
      { name: "bin/tool", type: "2", linkName: "/etc/passwd" },
      { name: "bin/dir", type: "5" },
    ]);

    expect(extractTarGzMember(archive, "bin/tool")._unsafeUnwrapErr()).toBe(
      "bin/tool in the archive is not a regular file",
    );
    expect(extractTarGzMember(archive, "bin/dir")._unsafeUnwrapErr()).toBe(
      "bin/dir in the archive is not a regular file",
    );
    expect(
      extractTarGzMember(Buffer.from("plain"), "bin/tool")._unsafeUnwrapErr(),
    ).toBe("the archive is not a readable .tar.gz file");
  });

  it("refuses invalid member sizes instead of looping", () => {
    const archive = tarGz([
      { name: "bin/other", size: "-1000\0" },
      { name: "bin/tool", data: fakeElf("x64") },
    ]);

    expect(extractTarGzMember(archive, "bin/tool")._unsafeUnwrapErr()).toBe(
      "the archive is truncated",
    );
  });

  it("accepts only relative member paths without dot segments", () => {
    expect(isSafeMemberPath("bin/glab")).toBe(true);
    for (const path of [
      "",
      "/bin/gh",
      "../gh",
      "bin/../gh",
      "bin//gh",
      "./gh",
    ]) {
      expect(isSafeMemberPath(path)).toBe(false);
    }
  });

  it("accepts only static ELF executables of the machine architecture", () => {
    expect(checkStaticElf(fakeElf("arm64"), "arm64").isOk()).toBe(true);
    expect(checkStaticElf(fakeElf("x64"), "arm64")._unsafeUnwrapErr()).toBe(
      "it is not built for arm64",
    );
    for (const kind of ["library", "interpreter"] as const) {
      expect(
        checkStaticElf(fakeElf("x64", { kind }), "x64")._unsafeUnwrapErr(),
      ).toBe("it is not statically linked");
    }
    const truncated = fakeElf("x64").subarray(0, 64 + 56 * 2);
    expect(checkStaticElf(truncated, "x64")._unsafeUnwrapErr()).toBe(
      "its program headers are invalid",
    );
    const outside = fakeElf("x64");
    outside.writeBigUInt64LE(0x900000n, 24);
    expect(checkStaticElf(outside, "x64")._unsafeUnwrapErr()).toBe(
      "its program headers are invalid",
    );
    const headerless = fakeElf("x64");
    headerless.writeUInt16LE(0, 56);
    expect(checkStaticElf(headerless, "x64")._unsafeUnwrapErr()).toBe(
      "its program headers are invalid",
    );
    expect(
      checkStaticElf(Buffer.from("#!/bin/sh\n"), "x64")._unsafeUnwrapErr(),
    ).toBe("it is not a 64-bit little-endian ELF executable");
  });

  it("pins every client for both architectures with HTTPS URLs and SHA-256 hashes", () => {
    for (const cli of [ghCli, glabCli, ntnCli]) {
      for (const build of Object.values(cli.builds)) {
        expect(build.url).toMatch(/^https:\/\//);
        expect(build.url).toContain(cli.version);
        expect(build.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(isSafeMemberPath(build.member ?? cli.name)).toBe(true);
      }
      expect(cli.builds.arm64.sha256).not.toBe(cli.builds.x64.sha256);
    }
  });
});
