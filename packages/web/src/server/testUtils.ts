import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AwilixContainer } from "awilix";
import { asFunction, asValue, createContainer, InjectionMode } from "awilix";
import { getTableName, sql } from "drizzle-orm";
import { Pool } from "pg";
import { pino } from "pino";
import pinoPretty from "pino-pretty";
import { afterAll, beforeAll, inject } from "vite-plus/test";

import { getAuth } from "@/server/auth";
import type { Cradle } from "@/server/cradle";
import { getDatabase } from "@/server/database/database";
import { schema } from "@/server/database/schema";
import { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { CredentialCipher } from "@/server/models/CredentialCipher";
import { PostgresCredentialStore } from "@/server/models/PostgresCredentialStore";
import { EmailAdapter } from "@/server/services/EmailAdapter";
import { serviceRegistrations } from "@/server/services/registrations";
import { ADMIN_DATABASE, TEMPLATE_DATABASE } from "@/server/testGlobalSetup";

export function useTestDependencies() {
  let databaseName: string | undefined;
  let database: ReturnType<typeof getDatabase> | undefined;
  let container: AwilixContainer<Cradle>;
  let runnerDir: string | undefined;
  const emailConnectionUrl = "smtp://localhost:1025";
  const systemEmailFrom = "test@localhost";

  beforeAll(async () => {
    const logger = pino({ level: "debug" }, pinoPretty());

    databaseName = `test_${randomUUID().replaceAll("-", "")}`;
    await cloneTemplateDatabase(databaseName);

    database = getDatabase({ logger }, databaseUrl(databaseName));
    runnerDir = realpathSync(mkdtempSync(join(tmpdir(), "test-runner-")));
    container = createContainer<Cradle>({
      injectionMode: InjectionMode.PROXY,
      strict: true,
    });

    // bearer:disable javascript_lang_hardcoded_secret
    container.register({
      ...serviceRegistrations,
      logger: asValue(logger),
      database: asValue(database),
      dataDir: asValue(testDataDir()),
      claudeCommand: asValue("claude"),
      runner: asValue(new TestLocalRunner(runnerDir)),
      email: asFunction(
        () =>
          new EmailAdapter({
            connectionUrl: emailConnectionUrl,
          }),
      ).singleton(),
      modelCredentials: asFunction(
        (deps: Cradle) =>
          new PostgresCredentialStore(
            deps.database,
            new CredentialCipher("test-auth-secret"),
          ),
      ).singleton(),
      auth: asFunction((deps: Cradle) =>
        getAuth(deps, {
          authSecret: "test-auth-secret",
          origin: "https://test.local",
          rateLimit: false,
          systemEmailFrom,
        }),
      ).singleton(),
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    if (runnerDir !== undefined) {
      rmSync(runnerDir, { recursive: true, force: true });
    }
    try {
      await database?.$client.end();
    } finally {
      if (databaseName !== undefined) {
        await dropDatabase(databaseName);
      }
    }
  });

  function getContainer() {
    return container;
  }

  function openDatabase() {
    if (databaseName === undefined) {
      throw new Error("The test database is not set up yet");
    }
    return getDatabase(
      { logger: container.resolve("logger") },
      databaseUrl(databaseName),
    );
  }

  async function nukeAppState() {
    const database = getContainer().resolve("database");
    const tables = Object.values(schema).map((table) => getTableName(table));

    for (const table of tables) {
      await database.execute(sql.raw(`TRUNCATE TABLE "${table}" CASCADE;`));
    }
  }

  return { getContainer, nukeAppState, openDatabase };
}

async function cloneTemplateDatabase(databaseName: string): Promise<void> {
  await withAdminConnection(async (admin) => {
    await admin.query(
      `CREATE DATABASE "${databaseName}" TEMPLATE "${TEMPLATE_DATABASE}"`,
    );
  });
}

async function dropDatabase(databaseName: string): Promise<void> {
  await withAdminConnection(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  });
}

async function withAdminConnection(
  run: (admin: Pool) => Promise<void>,
): Promise<void> {
  const admin = new Pool({ connectionString: databaseUrl(ADMIN_DATABASE) });

  try {
    await run(admin);
  } finally {
    await admin.end();
  }
}

function databaseUrl(databaseName: string): string {
  const url = new URL(inject("postgresUrl"));
  url.pathname = `/${databaseName}`;

  return url.toString();
}

function testDataDir(): string {
  const root = join(process.cwd(), "test-results", "data");
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, "data-"));
}

const SETUP_TIMEOUT_MS = 60_000;
