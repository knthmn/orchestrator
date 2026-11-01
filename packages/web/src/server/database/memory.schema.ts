import { sql } from "drizzle-orm";
import {
  customType,
  index,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type { MemoryCategory } from "@/definitions/memory.defn";

import { agentTable } from "./agent.schema";
import { userTable } from "./auth.schema";

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export const memoryEntryTable = snakeCase.table(
  "memory_entry",
  {
    id: uuid().primaryKey(),
    category: text().$type<MemoryCategory>().notNull(),
    content: text().notNull(),
    search: tsvector()
      .notNull()
      .generatedAlwaysAs(sql`to_tsvector('english', content)`),
    createdByAgentId: uuid().references(() => agentTable.id, {
      onDelete: "set null",
    }),
    createdByUserId: text().references(() => userTable.id, {
      onDelete: "set null",
    }),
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
    index("memory_entry_search_index").using("gin", table.search),
    index("memory_entry_updated_at_index").on(table.updatedAt),
  ],
);
