// @vitest-environment node
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { ok } from "neverthrow";
import { pino } from "pino";
import { expect, it, vi } from "vite-plus/test";

import { GondolinRunner } from "@/server/machines/GondolinRunner";
import { imageDirectory, readCurrentImage } from "@/server/machines/images";
import { machinePaths, ownerPaths } from "@/server/machines/paths";

async function run(env: ExecutionEnv, command: string): Promise<string> {
  let output = "";
  const result = await env.exec(
    command,
    { onOutput: (text) => (output += text) },
    BACKGROUND_CONTEXT,
  );
  if (!result.ok) throw result.error;
  expect(result.value.exitCode).toBe(0);
  return output;
}

it.skipIf(process.env["MACHINE_IT"] !== "1" || process.platform !== "linux")(
  "keeps guest-local /work across a checkpoint without creating a host work folder",
  async () => {
    const assets = machinePaths(process.env["MACHINE_IT_DATA_DIR"] ?? "data");
    const buildId = readCurrentImage(assets);
    if (buildId === undefined) throw new Error("No machine image is built");
    const paths = machinePaths(
      await realpath(await mkdtemp(join(tmpdir(), "gw-"))),
    );
    const owner = "guest-work-test";
    const attachments = join(paths.dataDir, "attachments");
    const runner = new GondolinRunner({
      logger: pino({ level: process.env["MACHINE_IT_LOG"] ?? "silent" }),
      paths,
      settings: () =>
        ok({
          memory: "1G",
          cpus: 1,
          diskSize: "8G",
          idleStopMinutes: 10,
          allowSoftwareEmulation: false,
          mounts: [],
          services: {},
        }),
      experimentalWorkspace: (id) => Promise.resolve(id === owner),
    });
    vi.stubEnv("MACHINE_ROOT_RECOVERY_FENCED_GENERATION", randomUUID());
    try {
      await mkdir(paths.images, { recursive: true });
      await cp(
        await realpath(imageDirectory(assets, buildId)),
        imageDirectory(paths, buildId),
        {
          recursive: true,
          dereference: true,
        },
      );
      await writeFile(paths.currentImageFile, `${buildId}\n`);
      await mkdir(attachments);
      await writeFile(join(attachments, "fixture"), "from the host\n");
      runner.setSharedMount("/attachments", {
        hostPath: attachments,
        readOnly: true,
      });

      const first = runner.env(owner, "/work");
      expect(await run(first, "pwd && echo guest > workspace-marker")).toBe(
        "/work\n",
      );
      expect(await run(first, "cat /attachments/fixture")).toBe(
        "from the host\n",
      );
      expect(existsSync(ownerPaths(paths, owner).work)).toBe(false);
      await runner.stop(owner);
      expect(
        await run(runner.env(owner, "/work"), "cat workspace-marker"),
      ).toBe("guest\n");
      expect(existsSync(ownerPaths(paths, owner).work)).toBe(false);
    } finally {
      try {
        await runner.close();
      } finally {
        vi.unstubAllEnvs();
        await rm(paths.dataDir, { recursive: true, force: true });
      }
    }
  },
  300_000,
);
