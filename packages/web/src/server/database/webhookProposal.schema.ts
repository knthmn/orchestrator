import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { ScopeActor } from "@/definitions/scope.defn";
import type {
  WebhookProposalConfig,
  WebhookProposalKind,
  WebhookProposalStatus,
} from "@/definitions/webhookProposal.defn";

import { agentTable } from "./agent.schema";
import { triggerTable } from "./trigger.schema";

export const webhookProposalTable = snakeCase.table(
  "webhook_proposal",
  {
    id: uuid().primaryKey(),
    kind: text().$type<WebhookProposalKind>().notNull(),
    webhookId: uuid().references(() => triggerTable.id, {
      onDelete: "cascade",
    }),
    agentId: uuid().references(() => agentTable.id, { onDelete: "set null" }),
    config: jsonb().$type<WebhookProposalConfig>().notNull(),
    baseVersion: text(),
    revision: integer().notNull().default(1),
    status: text().$type<WebhookProposalStatus>().notNull(),
    decidedBy: jsonb().$type<ScopeActor>(),
    decidedAt: timestamp(),
    note: text(),
    createdAt: timestamp().notNull().defaultNow(),
    updatedAt: timestamp().notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("webhook_proposal_pending_index")
      .on(table.webhookId)
      .where(sql`${table.status} = 'pending'`),
    index("webhook_proposal_status_index").on(table.status),
    index("webhook_proposal_agent_id_index").on(table.agentId),
  ],
);
