import { spawnSync } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "maintenance-output-"));
try {
  const server = join(directory, "server");
  await cp(resolve(".output/server"), server, { recursive: true });
  const result = spawnSync(
    process.execPath,
    [join(server, "maintenance/model-pool-transition.mjs"), "verify"],
    {
      cwd: directory,
      env: { NODE_ENV: "production" },
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  const expected = JSON.stringify({
    status: "ok",
    mode: "verify",
    sessions: 0,
    subagents: 0,
    conversations: 0,
  });
  if (
    result.status !== 0 ||
    result.stdout.trim() !== expected ||
    result.stderr !== ""
  ) {
    throw new Error(
      "The maintenance entry did not load from isolated server output",
    );
  }
  await rm(join(server, "maintenance/assets"), { recursive: true });
  const incomplete = spawnSync(
    process.execPath,
    [join(server, "maintenance/model-pool-transition.mjs"), "verify"],
    {
      cwd: directory,
      env: { NODE_ENV: "production" },
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  const failed = JSON.stringify({
    status: "failed",
    code: "MODEL_POOL_TRANSITION_FAILED",
  });
  if (
    incomplete.status !== 1 ||
    incomplete.stdout !== "" ||
    incomplete.stderr.trim() !== failed
  ) {
    throw new Error("The maintenance verifier accepted an incomplete artifact");
  }
  process.stdout.write(
    "The maintenance entry loads from isolated server output and rejects missing chunks.\n",
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
