import {
  bigint,
  customType,
  index,
  integer,
  jsonb,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { triggerTable } from "./trigger.schema";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const webhookTable = snakeCase.table("webhook", {
  triggerId: uuid()
    .primaryKey()
    .references(() => triggerTable.id, { onDelete: "cascade" }),
  token: text().notNull().unique(),
  purpose: text().notNull(),
  signingSecretKey: text(),
  maxBodyBytes: integer().notNull(),
  maxRequestsPerHour: integer().notNull(),
  requestCount: bigint({ mode: "number" }).notNull(),
  lastRequestAt: timestamp(),
});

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
