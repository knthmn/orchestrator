import {
  bigint,
  boolean,
  index,
  integer,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const timestampFields = {
  createdAt: timestamp().notNull(),
  updatedAt: timestamp().notNull(),
};

export const userTable = snakeCase.table("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull(),
  image: text(),
  ...timestampFields,
});

export const accountTable = snakeCase.table(
  "account",
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => userTable.id),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp(),
    refreshTokenExpiresAt: timestamp(),
    scope: text(),
    password: text(),
    ...timestampFields,
  },
  (table) => [
    uniqueIndex().on(table.providerId, table.accountId),
    index().on(table.userId),
  ],
);

export const verificationTable = snakeCase.table(
  "verification",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp().notNull(),
    ...timestampFields,
  },
  (table) => [index().on(table.identifier)],
);

export const sessionTable = snakeCase.table(
  "session",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => userTable.id),
    token: text().notNull(),
    expiresAt: timestamp().notNull(),
    ipAddress: text(),
    userAgent: text(),
    ...timestampFields,
  },
  (table) => [uniqueIndex().on(table.token), index().on(table.userId)],
);

export const rateLimitTable = snakeCase.table("rate_limit", {
  id: text().primaryKey(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: "bigint" }).notNull(),
});
