import { createHash } from "node:crypto";

import { and, asc, eq, isNull } from "drizzle-orm";

import type { Transaction } from "@/server/database/database";
import {
  secretGrantTable,
  secretTriggerTable,
  triggerSecretTable,
} from "@/server/database/secret.schema";
import {
  triggerTable,
  triggerTargetTable,
} from "@/server/database/trigger.schema";
import { webhookTable } from "@/server/database/webhook.schema";

export async function webhookVersion(
  database: Pick<Transaction, "select">,
  triggerId: string,
): Promise<string | undefined> {
  const [settings] = await database
    .select({
      name: triggerTable.name,
      handler: triggerTable.handler,
      allowedHosts: triggerTable.allowedHosts,
      purpose: webhookTable.purpose,
      maxBodyBytes: webhookTable.maxBodyBytes,
      maxRequestsPerHour: webhookTable.maxRequestsPerHour,
      signingPrivate: webhookTable.signingPrivate,
      signingSecretKey: webhookTable.signingSecretKey,
    })
    .from(triggerTable)
    .innerJoin(webhookTable, eq(webhookTable.triggerId, triggerTable.id))
    .where(and(eq(triggerTable.id, triggerId), isNull(triggerTable.deletedAt)));
  if (settings === undefined) return undefined;
  const targets = await database
    .select({ id: triggerTargetTable.agentId })
    .from(triggerTargetTable)
    .where(eq(triggerTargetTable.triggerId, triggerId))
    .orderBy(asc(triggerTargetTable.agentId));
  const grants = await database
    .select({ id: secretGrantTable.secretId })
    .from(secretGrantTable)
    .where(eq(secretGrantTable.triggerId, triggerId))
    .orderBy(asc(secretGrantTable.secretId));
  const bindings = await database
    .select({ id: secretTriggerTable.secretId })
    .from(secretTriggerTable)
    .where(eq(secretTriggerTable.triggerId, triggerId))
    .orderBy(asc(secretTriggerTable.secretId));
  const own = await database
    .select({ name: triggerSecretTable.name })
    .from(triggerSecretTable)
    .where(
      and(
        eq(triggerSecretTable.triggerId, triggerId),
        eq(triggerSecretTable.purpose, "handler"),
      ),
    )
    .orderBy(asc(triggerSecretTable.name));
  return createHash("sha256")
    .update(JSON.stringify([settings, targets, grants, bindings, own]))
    .digest("hex");
}
