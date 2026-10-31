import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { nanoid } from "nanoid";
import type { StartedTestContainer } from "testcontainers";

import {
  mailpitUrls,
  pushSchema,
  startMailpit,
  startPostgres,
} from "../src/server/testContainers.ts";
import { SERVER_ENV_FILE, SERVER_PORT, SERVER_URL } from "./serverEnv.ts";

const mode = process.argv[2];
if (mode !== "dev" && mode !== "prod") {
  throw new Error("Usage: node e2e/server.ts <dev|prod>");
}

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const vp = `${packageDir}node_modules/.bin/vp`;

const containerStarts: Promise<StartedTestContainer>[] = [];
let server: ChildProcess | undefined;
let stopping = false;

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => void stop(0));
}

const nodeEnv = mode === "prod" ? "production" : "development";

try {
  if (mode === "prod") {
    await run(vp, ["build"], {
      ...process.env,
      NODE_ENV: nodeEnv,
      VITE_ORIGIN: SERVER_URL,
    });
  }

  const postgresStart = startPostgres("postgres");
  const mailpitStart = startMailpit();
  containerStarts.push(postgresStart, mailpitStart);
  const [postgres, mailpit] = await Promise.all([postgresStart, mailpitStart]);

  const databaseUrl = postgres.getConnectionUri();
  await pushSchema(databaseUrl);

  const mailpitUrl = mailpitUrls(mailpit);
  const env = {
    ...process.env,
    NODE_ENV: nodeEnv,
    PORT: String(SERVER_PORT),
    NITRO_PORT: String(SERVER_PORT),
    VITE_ORIGIN: SERVER_URL,
    DATABASE_URL: databaseUrl,
    DATA_DIR: await mkdtemp(join(tmpdir(), "agent-orchestrator-e2e-")),
    EMAIL_CONNECTION_URL: mailpitUrl.smtp,
    SYSTEM_EMAIL_FROM: "test@example.com",
    AUTH_SECRET: nanoid(32),
    AUTH_RATE_LIMIT: "false",
    TRUSTED_PROXIES: "127.0.0.1",
  };

  await mkdir(dirname(SERVER_ENV_FILE), { recursive: true });
  await writeFile(
    SERVER_ENV_FILE,
    JSON.stringify({ mailpitBaseUrl: mailpitUrl.web }),
  );

  if (!stopping) {
    server = spawn(
      mode === "prod" ? process.execPath : vp,
      mode === "prod" ? [".output/server/index.mjs"] : ["dev"],
      { cwd: packageDir, stdio: "inherit", env },
    );
    server.once("error", () => void stop(1));
    server.once("exit", () => void stop(1));
  }
} catch (error) {
  if (!stopping) {
    await stopContainers();
    throw error;
  }
}

async function stop(exitCode: number) {
  if (stopping) return;
  stopping = true;
  if (
    server?.pid !== undefined &&
    server.exitCode === null &&
    server.signalCode === null
  ) {
    const exited = once(server, "exit");
    server.kill("SIGTERM");
    await exited;
  }
  await stopContainers();
  process.exit(exitCode);
}

async function stopContainers() {
  const started = await Promise.allSettled(containerStarts);
  await Promise.allSettled(
    started
      .filter((result) => result.status === "fulfilled")
      .map((result) => result.value.stop()),
  );
}

async function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(command, args, {
    cwd: packageDir,
    stdio: "inherit",
    env,
  });
  const [code] = (await once(child, "exit")) as [number | null];
  if (code !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with ${String(code)}`);
  }
}
