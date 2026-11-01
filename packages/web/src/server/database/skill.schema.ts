import { jsonb, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { SkillFiles } from "@/definitions/skill.defn";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";

export const skillTable = snakeCase.table("skill", {
  name: text().primaryKey(),
  files: jsonb().$type<SkillFiles>().notNull(),
  updatedByAgentId: uuid().references(() => agentTable.id, {
    onDelete: "set null",
  }),
  updatedByUserId: text().references(() => userTable.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp().notNull().defaultNow(),
  updatedAt: timestamp().notNull().defaultNow(),
});
