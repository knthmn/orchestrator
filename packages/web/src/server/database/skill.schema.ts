import {
  jsonb,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { SkillFiles } from "@/definitions/skill.defn";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";
import { scopeTable } from "./scope.schema";

export const skillTable = snakeCase.table(
  "skill",
  {
    id: uuid().primaryKey(),
    scopeId: uuid()
      .notNull()
      .references(() => scopeTable.id, { onDelete: "restrict" }),
    name: text().notNull(),
    files: jsonb().$type<SkillFiles>().notNull(),
    updatedByAgentId: uuid().references(() => agentTable.id, {
      onDelete: "set null",
    }),
    updatedByUserId: text().references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("skill_scope_name_index").on(table.scopeId, table.name),
  ],
);
