import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { AgentIcon, ViewLevel } from "@/definitions/agent.defn";
import type { ModelPoolId } from "@/definitions/modelPool.defn";

import { modelPoolTable } from "./models.schema";
import { scopeTable } from "./scope.schema";

export const agentTable = snakeCase.table(
  "agent",
  {
    id: uuid().primaryKey(),
    address: text().notNull().unique(),
    name: text().notNull(),
    role: text().notNull(),
    icon: text().$type<AgentIcon>().notNull().default("general"),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdByAgentId: uuid().references((): AnyPgColumn => agentTable.id),
    instructions: text().notNull(),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "restrict" }),
    poolId: uuid()
      .$type<ModelPoolId>()
      .notNull()
      .references(() => modelPoolTable.id, { onDelete: "restrict" }),
    viewLevel: text().$type<ViewLevel>().notNull().default("team"),
    managesScope: boolean().notNull().default(false),
    deskSessionId: text().notNull().unique(),
    archivedAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    index("agent_scope_id_index").on(table.scopeId),
    index("agent_pool_id_index").on(table.poolId),
    uniqueIndex("agent_name_lower_index").on(sql`lower(${table.name})`),
  ],
);
