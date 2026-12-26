import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type { WebhookRefusalReason } from "@/definitions/integrationEvent.defn";

import { triggerTable } from "./trigger.schema";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const webhookTable = snakeCase.table(
  "webhook",
  {
    triggerId: uuid()
      .primaryKey()
      .references(() => triggerTable.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    purpose: text().notNull(),
    signingSecretKey: text(),
    signingPrivate: boolean().notNull().default(false),
    maxBodyBytes: integer().notNull(),
    maxRequestsPerHour: integer().notNull(),
    requestCount: bigint({ mode: "number" }).notNull(),
    lastRequestAt: timestamp(),
    lastRefusedAt: timestamp(),
    lastRefusedReason: text().$type<WebhookRefusalReason>(),
  },
  (table) => [
    check(
      "webhook_signing_check",
      sql`not (${table.signingPrivate} and ${table.signingSecretKey} is not null)`,
    ),
  ],
);

export const webhookRequestTable = snakeCase.table(
  "webhook_request",
  {
    id: uuid().primaryKey(),
    triggerId: uuid()
      .notNull()
      .references(() => triggerTable.id, { onDelete: "cascade" }),
    receivedAt: timestamp().notNull(),
    method: text().notNull(),
    query: text().notNull(),
    headers: jsonb().$type<[string, string][]>().notNull(),
    body: bytea().notNull(),
    bodySize: integer().notNull(),
  },
  (table) => [
    index("webhook_request_trigger_received_index").on(
      table.triggerId,
      table.receivedAt,
    ),
  ],
);
