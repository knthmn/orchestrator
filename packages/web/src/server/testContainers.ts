import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

import { PostgreSqlContainer } from "@testcontainers/postgresql";
import {
  GenericContainer,
  type StartedTestContainer,
  Wait,
} from "testcontainers";

const POSTGRES_IMAGE = "postgres:18";
const MAILPIT_IMAGE = "axllent/mailpit:v1.31";
const MAILPIT_WEB_PORT = 8025;
const MAILPIT_SMTP_PORT = 1025;
const DATABASE_USER = "postgres";
// bearer:disable javascript_lang_hardcoded_secret
const DATABASE_PASSWORD = "postgres";
const CONTAINER_STARTUP_TIMEOUT_MS = 180_000;
const SCHEMA_PUSH_TIMEOUT_MS = 180_000;

export function startPostgres(database: string) {
  return new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase(database)
    .withUsername(DATABASE_USER)
    .withPassword(DATABASE_PASSWORD)
    .withWaitStrategy(
      Wait.forAll([
        Wait.forListeningPorts(),
        Wait.forLogMessage("is ready to accept connections"),
      ]),
    )
    .withStartupTimeout(CONTAINER_STARTUP_TIMEOUT_MS)
    .start();
}

export function startMailpit() {
  return new GenericContainer(MAILPIT_IMAGE)
    .withExposedPorts(MAILPIT_WEB_PORT, MAILPIT_SMTP_PORT)
    .withEnvironment({
      MP_MAX_MESSAGES: "5000",
      MP_SMTP_AUTH_ACCEPT_ANY: "1",
      MP_SMTP_AUTH_ALLOW_INSECURE: "1",
    })
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(CONTAINER_STARTUP_TIMEOUT_MS)
    .start();
}

export function mailpitUrls(container: StartedTestContainer) {
  const host = container.getHost();
  return {
    smtp: `smtp://${host}:${String(container.getMappedPort(MAILPIT_SMTP_PORT))}`,
    web: `http://${host}:${String(container.getMappedPort(MAILPIT_WEB_PORT))}`,
  };
}

export async function pushSchema(connectionUri: string): Promise<void> {
  const packageDir = fileURLToPath(new URL("../..", import.meta.url));
  await new Promise<void>((resolve, reject) => {
    execFile(
      `${packageDir}node_modules/.bin/drizzle-kit`,
      ["push"],
      {
        cwd: packageDir,
        env: { ...process.env, DATABASE_URL: connectionUri },
        timeout: SCHEMA_PUSH_TIMEOUT_MS,
      },
      (error, _stdout, stderr) => {
        if (error) {
          reject(
            new Error(`Failed to push database schema\n${stderr}`, {
              cause: error,
            }),
          );
          return;
        }
        resolve();
      },
    );
  });
}
