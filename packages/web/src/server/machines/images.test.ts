// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { machineBuildContext } from "@/server/machines/images";
import { type MachinePaths, machinePaths } from "@/server/machines/paths";

describe("machineBuildContext", () => {
  let dataDir: string;
  let paths: MachinePaths;
  const repository = "/repo/packages/web/machine";

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "images-"));
    paths = machinePaths(dataDir);
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it("uses the Dockerfile in DATA_DIR/machine and its folder", async () => {
    await mkdir(paths.customImageDir);
    await writeFile(join(paths.customImageDir, "Dockerfile"), "FROM debian");

    expect(machineBuildContext(paths, repository)).toEqual({
      dir: join(dataDir, "machine"),
      dockerfile: join(dataDir, "machine", "Dockerfile"),
      custom: true,
    });
  });

  it("uses the repository's Dockerfile without DATA_DIR/machine/Dockerfile", async () => {
    const fallback = {
      dir: repository,
      dockerfile: join(repository, "Dockerfile"),
      custom: false,
    };
    expect(machineBuildContext(paths, repository)).toEqual(fallback);

    await mkdir(join(paths.customImageDir, "Dockerfile"), { recursive: true });
    expect(machineBuildContext(paths, repository)).toEqual(fallback);
  });
});
