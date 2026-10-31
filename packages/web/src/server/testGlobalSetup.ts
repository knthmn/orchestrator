import type { TestProject } from "vite-plus/test/node";

import { pushSchema, startPostgres } from "@/server/testContainers";

export default async function setup(project: TestProject) {
  const postgresContainer = await startPostgres(TEMPLATE_DATABASE);

  try {
    await pushSchema(postgresContainer.getConnectionUri());
  } catch (error) {
    await postgresContainer.stop().catch(() => undefined);
    throw error;
  }

  const postgresUrl = new URL(postgresContainer.getConnectionUri());
  postgresUrl.pathname = `/${ADMIN_DATABASE}`;

  project.provide("postgresUrl", postgresUrl.toString());

  return async () => {
    await postgresContainer.stop();
  };
}

export const TEMPLATE_DATABASE = "test_template";
export const ADMIN_DATABASE = "postgres";

declare module "vitest" {
  export interface ProvidedContext {
    postgresUrl: string;
  }
}
