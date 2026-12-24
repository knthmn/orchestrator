import { and, eq, isNotNull, not, or, type SQL, sql } from "drizzle-orm";

import type { Transaction } from "@/server/database/database";
import {
  secretTable,
  secretTriggerTable,
  triggerSecretTable,
} from "@/server/database/secret.schema";
import { webhookTable } from "@/server/database/webhook.schema";

export class RunRefused extends Error {
  constructor(readonly reason: "SIGNING_KEY_MISSING" | "TRIGGER_DELETED") {
    super(`The run was refused: ${reason}`);
    this.name = "RunRefused";
  }
}

export function signingKeyMissing(database: Pick<Transaction, "select">) {
  const own = database
    .select({ id: triggerSecretTable.id })
    .from(triggerSecretTable)
    .where(
      and(
        eq(triggerSecretTable.triggerId, webhookTable.triggerId),
        eq(triggerSecretTable.purpose, "signing"),
      ),
    );
  const shared = boundSecret(database, isNotNull(secretTable.value));
  return sql<boolean>`(${or(
    and(eq(webhookTable.signingPrivate, true), not(sql`exists ${own}`)),
    and(isNotNull(webhookTable.signingSecretKey), not(sql`exists ${shared}`)),
  )})`;
}

export function signingSecretDeleted(database: Pick<Transaction, "select">) {
  return sql<boolean>`(${and(
    isNotNull(webhookTable.signingSecretKey),
    not(sql`exists ${boundSecret(database)}`),
  )})`;
}

function boundSecret(database: Pick<Transaction, "select">, condition?: SQL) {
  return database
    .select({ id: secretTable.id })
    .from(secretTriggerTable)
    .innerJoin(secretTable, eq(secretTable.id, secretTriggerTable.secretId))
    .where(
      and(
        eq(secretTriggerTable.triggerId, webhookTable.triggerId),
        eq(secretTable.key, webhookTable.signingSecretKey),
        condition,
      ),
    );
}
