import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AwilixContainer } from "awilix";
import { asFunction, asValue, createContainer, InjectionMode } from "awilix";
import { getTableName, sql } from "drizzle-orm";
import { pino } from "pino";
import pinoPretty from "pino-pretty";
import { afterAll, beforeAll, inject } from "vite-plus/test";

import type { DeskUpdate } from "@/definitions/desk.defn";
import { getAuth } from "@/server/auth";
import type { Cradle } from "@/server/cradle";
import { getDatabase } from "@/server/database/database";
import { schema } from "@/server/database/schema";
import { TestLocalRunner } from "@/server/machines/testLocalRunner";
import { CredentialCipher } from "@/server/models/CredentialCipher";
import { PostgresCredentialStore } from "@/server/models/PostgresCredentialStore";
import type { AgentRow } from "@/server/services/AgentService";
import { EmailAdapter } from "@/server/services/EmailAdapter";
import { serviceRegistrations } from "@/server/services/registrations";
import { readyIntegrationClis } from "@/server/services/testIntegrationClis";
import {
  dropDatabase,
  recreateDatabase,
  withDatabase,
} from "@/server/testContainers";

export function useTestDependencies() {
  let databaseName: string | undefined;
  let database: ReturnType<typeof getDatabase> | undefined;
  let container: AwilixContainer<Cradle>;
  let runnerDir: string | undefined;
  const emailConnectionUrl = "smtp://localhost:1025";
  const systemEmailFrom = "test@localhost";

  beforeAll(async () => {
    const logger = pino({ level: "debug" }, pinoPretty());

    databaseName = `${inject("templateDatabase")}_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    await recreateDatabase(
      inject("postgresAdminUrl"),
      databaseName,
      inject("templateDatabase"),
    );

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
      newAgentWorkspace: asValue("host"),
      claudeCommand: asValue("claude"),
      runner: asValue(new TestLocalRunner(runnerDir)),
      integrationClis: asValue(readyIntegrationClis),
      email: asFunction(
        () =>
          new EmailAdapter({
            connectionUrl: emailConnectionUrl,
          }),
      ).singleton(),
      secretCipher: asValue(
        new CredentialCipher(Buffer.alloc(32, 1), "agent-secrets"),
      ),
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
        await dropDatabase(inject("postgresAdminUrl"), databaseName);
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

export async function firstDeskUpdate(
  cradle: Pick<Cradle, "desks">,
  agentId: string,
): Promise<DeskUpdate> {
  const controller = new AbortController();
  const updates = (
    await cradle.desks.updates(agentId, controller.signal)
  )._unsafeUnwrap();
  const first = await updates.next();
  controller.abort();
  await updates.return(undefined);
  if (first.done === true) throw new Error("The desk sent no update");
  return first.value;
}

export async function seededAgent(
  cradle: Pick<Cradle, "agents">,
): Promise<AgentRow> {
  await cradle.agents.seed();
  const [agent] = await cradle.agents.list({ archived: false });
  if (agent === undefined) throw new Error("No seeded agent");
  return agent;
}

function databaseUrl(databaseName: string): string {
  return withDatabase(inject("postgresAdminUrl"), databaseName);
}

function testDataDir(): string {
  const root = join(process.cwd(), "test-results", "data");
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, "data-"));
}

const SETUP_TIMEOUT_MS = 60_000;

export async function completeConnection(
  cradle: Cradle,
  ...args: Parameters<Cradle["oauth"]["complete"]>
) {
  const result = await cradle.oauth.complete(...args);
  return result.map((value) => {
    if (!("integrationId" in value))
      throw new Error("The sign-in linked a person, not a connection.");
    return value;
  });
}
