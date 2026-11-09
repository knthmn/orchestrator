import { isNotNull, isNull } from "drizzle-orm";
import {
  boolean,
  index,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";
import { scopeTable } from "./scope.schema";
import { secretTable } from "./secret.schema";

export const integrationTable = snakeCase.table(
  "integration",
  {
    id: uuid().primaryKey(),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "restrict" }),
    agentId: uuid().references(() => agentTable.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    credentialSecretId: uuid().references(() => secretTable.id, {
      onDelete: "set null",
    }),
    signingSecretId: uuid().references(() => secretTable.id, {
      onDelete: "set null",
    }),
    signingSecretIgnoredAt: timestamp(),
    signingSecretRecordedAt: timestamp(),
    allowUnknownSenders: boolean().notNull().default(false),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("integration_scope_kind_index")
      .on(table.scopeId, table.kind)
      .where(isNull(table.agentId)),
    uniqueIndex("integration_agent_kind_index")
      .on(table.agentId, table.kind)
      .where(isNotNull(table.agentId)),
    index("integration_credential_index").on(table.credentialSecretId),
    index("integration_signing_secret_index").on(table.signingSecretId),
  ],
);

export const integrationObjectTable = snakeCase.table(
  "integration_object",
  {
    integrationId: uuid()
      .notNull()
      .references(() => integrationTable.id, { onDelete: "cascade" }),
    objectRef: text().notNull(),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
    ownedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.objectRef] }),
    index("integration_object_agent_index").on(table.agentId),
  ],
);

export const externalIdentityTable = snakeCase.table(
  "external_identity",
  {
    kind: text().notNull(),
    externalUserId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    handle: text(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.externalUserId] }),
    index("external_identity_user_index").on(table.userId),
  ],
);
