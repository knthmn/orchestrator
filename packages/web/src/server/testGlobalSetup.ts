import type { TestProject } from "vite-plus/test/node";

import {
  pushSchema,
  startTestPostgres,
  testDatabaseBaseName,
} from "@/server/testContainers";

export default async function setup(project: TestProject) {
  const postgres = await startTestPostgres(testDatabaseBaseName());

  try {
    await pushSchema(postgres.databaseUrl);
  } catch (error) {
    await postgres.stop().catch(() => undefined);
    throw error;
  }

  project.provide("postgresAdminUrl", postgres.adminUrl);
  project.provide("templateDatabase", postgres.databaseName);

  return async () => {
    await postgres.stop();
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    postgresAdminUrl: string;
    templateDatabase: string;
  }
}
