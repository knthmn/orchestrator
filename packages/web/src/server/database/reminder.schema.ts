import { sql } from "drizzle-orm";
import { index, snakeCase, timestamp, uuid } from "drizzle-orm/pg-core";

import { agentTable } from "./agent.schema";
import { utf8 } from "./utf8";

export const reminderTable = snakeCase.table(
  "reminder",
  {
    id: uuid().primaryKey(),
    agentId: uuid()
      .notNull()
      .references(() => agentTable.id, { onDelete: "cascade" }),
    message: utf8().notNull(),
    dueAt: timestamp().notNull(),
    claimedAt: timestamp(),
    deliveredAt: timestamp(),
    cancelledAt: timestamp(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    index("reminder_agent_id_index").on(table.agentId),
    index("reminder_pending_due_at_index")
      .on(table.dueAt)
      .where(
        sql`${table.deliveredAt} is null and ${table.cancelledAt} is null`,
      ),
  ],
);
