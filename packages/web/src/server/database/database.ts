import { type Logger as DrizzleLogger } from "drizzle-orm/logger";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import type { Logger } from "pino";

import type { Cradle } from "@/server/cradle";

import { relations } from "./schema";

export const getDatabase = (
  deps: Pick<Cradle, "logger">,
  client: string | Pool,
) => {
  const database = drizzle({
    ...(typeof client === "string" ? { connection: client } : { client }),
    relations,
    logger: new PinoDrizzleLogger(deps.logger),
  });
  database.$client.on("connect", (connection) => {
    connection.on("error", (error) => {
      deps.logger.warn({ err: error }, "A database connection failed");
    });
  });
  database.$client.on("error", () => undefined);
  return database;
};

class PinoDrizzleLogger implements DrizzleLogger {
  constructor(private logger: Logger) {}

  logQuery(query: string) {
    this.logger.trace({ query }, "Executed query");
  }
}

export type Drizzle = ReturnType<typeof getDatabase>;
export type Transaction = Parameters<Parameters<Drizzle["transaction"]>[0]>[0];

export function hasPostgresErrorCode(error: unknown, code: string): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ("code" in current && current.code === code) return true;
  }
  return false;
}

export function violatedConstraint(
  error: unknown,
  code: string,
): string | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ("code" in current && current.code === code) {
      return "constraint" in current && typeof current.constraint === "string"
        ? current.constraint
        : undefined;
    }
  }
  return undefined;
}
