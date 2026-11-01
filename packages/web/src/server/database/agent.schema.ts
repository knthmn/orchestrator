import { sql } from "drizzle-orm";
import {
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { ModelTierName } from "@/definitions/modelTier.defn";

export const agentTable = snakeCase.table(
  "agent",
  {
    id: uuid().primaryKey(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    role: text().notNull(),
    instructions: text().notNull(),
    tier: text().$type<ModelTierName>().notNull(),
    deskSessionId: text().notNull().unique(),
    archivedAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("agent_name_lower_index").on(sql`lower(${table.name})`),
  ],
);
