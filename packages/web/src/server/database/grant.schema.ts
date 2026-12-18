import { sql } from "drizzle-orm";
import {
  index,
  jsonb,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  GrantChange,
  GrantRecipientRef,
  GrantResourceKind,
} from "@/definitions/grant.defn";
import type { ScopeActor } from "@/definitions/scope.defn";

export const grantEventTable = snakeCase.table(
  "grant_event",
  {
    id: uuid().primaryKey().defaultRandom(),
    resourceKind: text().$type<GrantResourceKind>().notNull(),
    resourceId: uuid().notNull(),
    resourceName: text().notNull(),
    recipient: jsonb().$type<GrantRecipientRef>().notNull(),
    change: text().$type<GrantChange>().notNull(),
    level: text(),
    actor: jsonb().$type<ScopeActor>(),
    createdAt: timestamp()
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index("grant_event_resource_index").on(
      table.resourceKind,
      table.resourceId,
      table.createdAt,
    ),
  ],
);
