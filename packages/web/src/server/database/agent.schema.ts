import { snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const agentTable = snakeCase.table("agent", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull().unique(),
  deskSessionId: text().notNull().unique(),
  createdAt: timestamp().notNull().defaultNow(),
});
