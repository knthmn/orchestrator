import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { ViewLevel } from "@/definitions/agent.defn";
import type { ModelTierName } from "@/definitions/modelTier.defn";

import { scopeTable } from "./scope.schema";

export const agentTable = snakeCase.table(
  "agent",
  {
    id: uuid().primaryKey(),
    address: text().notNull().unique(),
    name: text().notNull(),
    role: text().notNull(),
    instructions: text().notNull(),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "restrict" }),
    tier: text().$type<ModelTierName>().notNull(),
    viewLevel: text().$type<ViewLevel>().notNull().default("team"),
    managesScope: boolean().notNull().default(false),
    deskSessionId: text().notNull().unique(),
    experimentalGuestWorkspace: boolean().notNull().default(false),
    archivedAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    index("agent_scope_id_index").on(table.scopeId),
    uniqueIndex("agent_name_lower_index").on(sql`lower(${table.name})`),
  ],
);
