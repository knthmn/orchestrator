import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  jsonb,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { AgentKind, ViewLevel } from "@/definitions/agent.defn";
import type { ModelPoolId } from "@/definitions/modelPool.defn";
import type { PersonActor } from "@/definitions/scope.defn";
import type { Workspace } from "@/server/machines/Runner";

import { modelPoolTable } from "./models.schema";
import { scopeTable } from "./scope.schema";

export const agentTable = snakeCase.table(
  "agent",
  {
    id: uuid().primaryKey(),
    address: text().notNull().unique(),
    name: text().notNull(),
    role: text().notNull(),
    kind: text().$type<AgentKind>().notNull().default("general"),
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
    administrator: boolean().notNull().default(false),
    administratorGrantedAt: timestamp(),
    administratorGrantedBy: jsonb().$type<PersonActor>(),
    deskSessionId: text().notNull().unique(),
    workspace: text().$type<Workspace>().notNull().default("host"),
    archivedAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    index("agent_scope_id_index").on(table.scopeId),
    index("agent_pool_id_index").on(table.poolId),
    uniqueIndex("agent_scope_name_lower_index").on(
      table.scopeId,
      sql`lower(${table.name})`,
    ),
  ],
);
