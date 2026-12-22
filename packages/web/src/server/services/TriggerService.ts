import { randomBytes, randomUUID } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  lt,
  or,
  notInArray,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import { normalizeAgentRef } from "@/definitions/agent.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import {
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
} from "@/definitions/secret.defn";
import {
  type SigningSecretChoice,
  type TriggerCreator,
  type TriggerDto,
  type TriggerKind,
  type TriggerResponse,
  WEBHOOK_BODY_DEFAULT_BYTES,
  WEBHOOK_RATE_DEFAULT_PER_HOUR,
  WEBHOOKS_MAX,
  type WebhookDto,
  type WebhookSettings,
  type TriggerLogEntry,
  type TriggerMessage,
  type TriggerRunDto,
  type TriggerRunCursor,
  type TriggerRunStatus,
  type TriggerSchedule,
  type TriggerTestDto,
} from "@/definitions/trigger.defn";
import {
  checkSchedule,
  describeSchedule,
  nextRunAfter,
  sameRuns,
} from "@/lib/triggerSchedule";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { integrationTable } from "@/server/database/integration.schema";
import {
  secretGrantTable,
  secretTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import {
  triggerRunTable,
  triggerTable,
  triggerTargetTable,
} from "@/server/database/trigger.schema";
import { webhookTable } from "@/server/database/webhook.schema";
import { parseInboundResult } from "@/server/integrations/inbound";
import type { InboundHandlerSpec } from "@/server/integrations/kinds";
import type { AgentRow } from "@/server/services/AgentService";
import { logGrant, removeTriggerGrants } from "@/server/services/grants";
import type { IntegrationRow } from "@/server/services/IntegrationService";
import { isNotionVerification } from "@/server/services/WebhookService";
import {
  callHandle,
  checkHandler,
  type HandlerEvent,
  type HandlerOptions,
  type HandlerRequest,
  runHandler,
} from "@/server/triggers/handlerSandbox";
import { checkHost } from "@/server/triggers/hosts";
import {
  formatRequest,
  untrustedMessage,
} from "@/server/triggers/webhookFormat";

import { declarerControls } from "./SecretService";

type Deps = Pick<
  Cradle,
  | "database"
  | "desks"
  | "secrets"
  | "logger"
  | "integrations"
  | "integrationKinds"
>;

export type TriggerRow = typeof triggerTable.$inferSelect;
export type TriggerRunRow = typeof triggerRunTable.$inferSelect;

export type WebhookRow = typeof webhookTable.$inferSelect;

export type TriggerIntegration = Pick<
  IntegrationRow,
  | "id"
  | "kind"
  | "config"
  | "name"
  | "eventAgentId"
  | "authMode"
  | "credentialCiphertext"
  | "signingCiphertext"
  | "allowUnknownSenders"
>;

export type Trigger = TriggerRow & {
  owner: AgentRow | null;
  unusableKeys: string[];
  lastRunError: string | null;
  integration: TriggerIntegration | null;
  targets: AgentRow[];
  secretKeys: string[];
  webhook: (WebhookRow & { signingSecretSet: boolean }) | null;
};

export type TriggerInput = {
  name: string;
  kind: TriggerKind;
  schedule: TriggerSchedule | null;
  webhook: WebhookSettings | null;
  targetIds: string[];
  message: string | null;
  handler: string | null;
  allowedHosts: string[];
  secretKeys: string[];
};

export type TriggerChanges = {
  [K in Exclude<keyof TriggerInput, "kind">]?: TriggerInput[K] | undefined;
};

export type TriggerError =
  | { type: "TRIGGER_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "MESSAGE_OR_HANDLER" }
  | { type: "INVALID_HANDLER"; data: { message: string } }
  | { type: "INVALID_SCHEDULE"; data: { message: string } }
  | { type: "INVALID_TIME_ZONE" }
  | { type: "RUN_AT_IN_PAST" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "AGENT_ARCHIVED" }
  | { type: "OWNED_BY_AGENT" }
  | { type: "SECRET_NOT_FOUND"; data: { key: string } }
  | { type: "SECRET_NOT_GRANTED"; data: { key: string } }
  | { type: "SECRET_KEY_TAKEN"; data: { key: string } }
  | { type: "RUN_NOT_FOUND" }
  | { type: "TRIGGER_DONE" }
  | { type: "INVALID_HOST"; data: { host: string } }
  | { type: "HANDLER_REQUIRED" }
  | { type: "INVALID_WEBHOOK"; data: { message: string } }
  | { type: "TOO_MANY_WEBHOOKS" }
  | { type: "INVALID_SECRET_VALUE" };

export const WEBHOOK_TOKEN_BYTES = 32;

export function scheduleRunKey(scheduledFor: Date): string {
  return `schedule:${scheduledFor.toISOString()}`;
}

export class TriggerService {
  fetch: HandlerOptions["fetch"] = undefined;

  constructor(private readonly deps: Deps) {}

  async list(
    options: { targetAgentId?: string | undefined } = {},
  ): Promise<Trigger[]> {
    const rows =
      options.targetAgentId === undefined
        ? await this.deps.database
            .select()
            .from(triggerTable)
            .where(
              and(
                isNull(triggerTable.deletedAt),
                isNull(triggerTable.integrationId),
              ),
            )
            .orderBy(asc(triggerTable.name))
        : (
            await this.deps.database
              .select({ trigger: triggerTable })
              .from(triggerTable)
              .innerJoin(
                triggerTargetTable,
                and(
                  eq(triggerTargetTable.triggerId, triggerTable.id),
                  eq(triggerTargetTable.agentId, options.targetAgentId),
                ),
              )
              .where(isNull(triggerTable.deletedAt))
              .orderBy(asc(triggerTable.name))
          ).map((row) => row.trigger);
    return this.#withDetails(rows);
  }

  async get(id: string): Promise<Result<Trigger, TriggerError>> {
    const [row] = await this.deps.database
      .select()
      .from(triggerTable)
      .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)));
    return this.#one(row);
  }

  async getByName(name: string): Promise<Result<Trigger, TriggerError>> {
    const [row] = await this.deps.database
      .select()
      .from(triggerTable)
      .where(and(eq(triggerTable.name, name), isNull(triggerTable.deletedAt)));
    return this.#one(row);
  }

  async create(
    input: TriggerInput,
    createdBy: TriggerCreator,
    options: { id?: string; now?: Date } = {},
  ): Promise<Result<Trigger, TriggerError>> {
    const id = options.id ?? randomUUID();
    if (options.id !== undefined) {
      const existing = await this.get(id);
      if (existing.isOk()) return existing;
    }
    const now = options.now ?? new Date();
    const ownerAgentId = createdBy.type === "agent" ? createdBy.agentId : null;
    const targetIds = ownerAgentId === null ? input.targetIds : [ownerAgentId];
    if (input.kind === "webhook") {
      const [row] = await this.deps.database
        .select({ total: sql<number>`count(*)::int` })
        .from(webhookTable)
        .innerJoin(triggerTable, eq(triggerTable.id, webhookTable.triggerId))
        .where(isNull(triggerTable.deletedAt));
      if ((row?.total ?? 0) >= WEBHOOKS_MAX) {
        return err({ type: "TOO_MANY_WEBHOOKS" });
      }
    }
    const signing = await this.#signingSecret(
      ownerAgentId,
      input.name,
      input.webhook?.signingSecret,
      undefined,
    );
    if (signing.isErr()) return err(signing.error);
    const signingKey = signing.value?.key;
    const checked = await this.#check(
      ownerAgentId,
      {
        ...input,
        targetIds,
        secretKeys:
          input.handler === null
            ? []
            : input.secretKeys.filter((key) => key !== signingKey),
      },
      now,
      true,
    );
    if (checked.isErr()) return err(checked.error);
    const secretIds = withSecret(checked.value.secretIds, signing.value);
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx.insert(triggerTable).values({
          id,
          ownerAgentId,
          name: input.name,
          kind: input.kind,
          message: input.message,
          handler: input.handler,
          allowedHosts: checked.value.hosts,
          state: null,
          createdBy,
          failing: false,
          schedule: input.schedule,
          nextRunAt: checked.value.nextRunAt,
        });
        if (input.kind === "webhook" && input.webhook !== null) {
          await tx.insert(webhookTable).values({
            triggerId: id,
            token: randomBytes(WEBHOOK_TOKEN_BYTES).toString("base64url"),
            purpose: input.webhook.purpose,
            signingSecretKey: signing.value?.key ?? null,
            maxBodyBytes: input.webhook.maxBodyBytes,
            maxRequestsPerHour: input.webhook.maxRequestsPerHour,
            requestCount: 0,
          });
        }
        await setTargets(tx, id, targetIds);
        if (signing.value !== undefined)
          await this.deps.secrets.writeSigningSecret(tx, signing.value);
        await this.#setSecrets(tx, {
          triggerId: id,
          triggerName: input.name,
          ownerAgentId,
          secretIds,
          signingKey,
          actor: createdBy,
        });
      });
    } catch (error) {
      if (error instanceof SecretGrantChanged)
        return err({ type: "SECRET_NOT_FOUND", data: { key: error.key } });
      if (uniqueViolation(error) === "secret_key_index") {
        const key = signing.value?.key ?? "";
        return err({ type: "SECRET_KEY_TAKEN", data: { key } });
      }
      if (uniqueViolation(error) === "trigger_name_live_index") {
        return err({ type: "NAME_TAKEN" });
      }
      if (uniqueViolation(error) === "trigger_pkey") return this.get(id);
      throw error;
    }
    return this.get(id);
  }

  async update(
    id: string,
    changes: TriggerChanges,
    options: { now?: Date; actor?: TriggerCreator } = {},
  ): Promise<Result<Trigger, TriggerError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const current = existing.value;
    if (current.integrationId !== null) {
      return err({ type: "TRIGGER_NOT_FOUND" });
    }
    const actor = options.actor ?? current.createdBy;
    if (current.ownerAgentId !== null) {
      if (actor.type !== "agent") return err({ type: "OWNED_BY_AGENT" });
      if (actor.agentId !== current.ownerAgentId)
        return err({ type: "TRIGGER_NOT_FOUND" });
      if (changes.targetIds !== undefined)
        return err({ type: "OWNED_BY_AGENT" });
    } else if (actor.type === "agent") {
      return err({ type: "TRIGGER_NOT_FOUND" });
    }
    const merged: TriggerInput = {
      name: changes.name ?? current.name,
      kind: current.kind,
      schedule:
        changes.schedule !== undefined ? changes.schedule : current.schedule,
      webhook:
        changes.webhook ??
        (current.webhook === null
          ? null
          : {
              purpose: current.webhook.purpose,
              maxBodyBytes: current.webhook.maxBodyBytes,
              maxRequestsPerHour: current.webhook.maxRequestsPerHour,
            }),
      targetIds: changes.targetIds ?? current.targets.map((agent) => agent.id),
      message:
        changes.message !== undefined ? changes.message : current.message,
      handler:
        changes.handler !== undefined ? changes.handler : current.handler,
      allowedHosts: changes.allowedHosts ?? current.allowedHosts,
      secretKeys: changes.secretKeys ?? current.secretKeys,
    };
    if (changes.message != null && changes.handler === undefined) {
      merged.handler = null;
    }
    if (changes.handler != null && changes.message === undefined) {
      merged.message = null;
    }
    const dropsGrants =
      merged.handler === null && current.secretKeys.length > 0;
    if (merged.handler === null) merged.secretKeys = [];
    const now = options.now ?? new Date();
    const scheduleChanged =
      changes.schedule != null &&
      (current.schedule === null ||
        !sameRuns(changes.schedule, current.schedule));
    const signingChoice = changes.webhook?.signingSecret;
    const currentSigningKey = current.webhook?.signingSecretKey ?? undefined;
    const boundId = await this.#boundSigningSecret(id, currentSigningKey);
    const signing = await this.#signingSecret(
      current.ownerAgentId,
      merged.name,
      signingChoice,
      boundId,
    );
    if (signing.isErr()) return err(signing.error);
    const nextSigning =
      signingChoice === undefined
        ? currentSigningKey === undefined || boundId === undefined
          ? undefined
          : { id: boundId, key: currentSigningKey }
        : signing.value;
    const nextSigningKey = nextSigning?.key;
    const grantsChanged =
      dropsGrants ||
      changes.secretKeys !== undefined ||
      changes.webhook?.signingSecret !== undefined;
    const keepKeys =
      current.ownerAgentId === null
        ? []
        : merged.secretKeys.filter(
            (key) =>
              current.secretKeys.includes(key) &&
              key !== nextSigningKey &&
              key !== currentSigningKey,
          );
    merged.secretKeys = merged.secretKeys.filter(
      (key) =>
        !keepKeys.includes(key) &&
        key !== nextSigningKey &&
        key !== currentSigningKey,
    );
    const checked = await this.#check(
      current.ownerAgentId,
      merged,
      now,
      scheduleChanged,
      { targetsChanged: changes.targetIds !== undefined },
    );
    if (checked.isErr()) return err(checked.error);
    const secretIds = withSecret(checked.value.secretIds, nextSigning);
    try {
      await this.deps.database.transaction(async (tx) => {
        const [locked] = await tx
          .select({ nextRunAt: triggerTable.nextRunAt })
          .from(triggerTable)
          .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)))
          .for("update");
        const waiting =
          locked?.nextRunAt == null
            ? undefined
            : await this.#runByKey(id, scheduleRunKey(locked.nextRunAt));
        const reschedule = scheduleChanged && waiting?.status !== "pending";
        await tx
          .update(triggerTable)
          .set({
            name: merged.name,
            message: merged.message,
            handler: merged.handler,
            allowedHosts: checked.value.hosts,
            schedule: merged.schedule,
            ...(reschedule ? { nextRunAt: checked.value.nextRunAt } : {}),
            updatedAt: now,
          })
          .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)));
        if (changes.webhook != null && current.webhook !== null) {
          await tx
            .update(webhookTable)
            .set({
              purpose: changes.webhook.purpose,
              maxBodyBytes: changes.webhook.maxBodyBytes,
              maxRequestsPerHour: changes.webhook.maxRequestsPerHour,
              ...(signingChoice === undefined
                ? {}
                : { signingSecretKey: signing.value?.key ?? null }),
            })
            .where(eq(webhookTable.triggerId, id));
        }
        if (changes.targetIds !== undefined) {
          await setTargets(tx, id, changes.targetIds);
        }
        if (signing.value !== undefined)
          await this.deps.secrets.writeSigningSecret(tx, signing.value);
        if (grantsChanged) {
          await this.#setSecrets(tx, {
            triggerId: id,
            triggerName: merged.name,
            ownerAgentId: current.ownerAgentId,
            secretIds,
            signingKey: nextSigningKey,
            keepKeys,
            actor,
          });
        }
      });
    } catch (error) {
      if (error instanceof SecretGrantChanged)
        return err({ type: "SECRET_NOT_FOUND", data: { key: error.key } });
      if (uniqueViolation(error) === "secret_key_index") {
        const key = signing.value?.key ?? "";
        return err({ type: "SECRET_KEY_TAKEN", data: { key } });
      }
      if (uniqueViolation(error) === "trigger_name_live_index") {
        return err({ type: "NAME_TAKEN" });
      }
      throw error;
    }
    return this.get(id);
  }

  async pause(id: string): Promise<Result<Trigger, TriggerError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    if (isDone(existing.value)) return err({ type: "TRIGGER_DONE" });
    await this.deps.database
      .update(triggerTable)
      .set({ pausedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(triggerTable.id, id),
          isNull(triggerTable.pausedAt),
          isNull(triggerTable.deletedAt),
        ),
      );
    return this.get(id);
  }

  async resume(
    id: string,
    now = new Date(),
  ): Promise<Result<Trigger, TriggerError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const trigger = existing.value;
    const waiting =
      trigger.nextRunAt === null
        ? undefined
        : await this.#runByKey(trigger.id, scheduleRunKey(trigger.nextRunAt));
    const nextRunAt =
      waiting?.status === "pending"
        ? trigger.nextRunAt
        : trigger.schedule === null || isDone(trigger)
          ? null
          : trigger.schedule.type === "once"
            ? new Date(
                Math.max(Date.parse(trigger.schedule.runAt), now.getTime()),
              )
            : nextRunAfter(trigger.schedule, now);
    await this.deps.database
      .update(triggerTable)
      .set({ pausedAt: null, nextRunAt, updatedAt: now })
      .where(eq(triggerTable.id, id));
    return this.get(id);
  }

  async createForIntegration(input: {
    integrationId: string;
    name: string;
    allowedHosts: string[];
    spec: InboundHandlerSpec;
  }): Promise<Result<Trigger, TriggerError>> {
    const id = randomUUID();
    const now = new Date();
    const nextRunAt =
      input.spec.schedule === undefined
        ? null
        : nextRunAfter(input.spec.schedule, now);
    for (let attempt = 1; ; attempt++) {
      const name =
        attempt === 1
          ? input.name
          : `${input.name}-${id.slice(0, 4 + attempt)}`;
      try {
        await this.deps.database.transaction(async (tx) => {
          await tx.insert(triggerTable).values({
            id,
            ownerAgentId: null,
            name,
            kind: input.spec.type,
            integrationId: input.integrationId,
            integrationHandler: input.spec.name,
            message: null,
            handler: null,
            allowedHosts: input.allowedHosts,
            state: null,
            createdBy: {
              type: "integration",
              integrationId: input.integrationId,
            },
            failing: false,
            schedule: input.spec.schedule ?? null,
            nextRunAt,
          });
          if (input.spec.type === "webhook") {
            await tx.insert(webhookTable).values({
              triggerId: id,
              token: randomBytes(WEBHOOK_TOKEN_BYTES).toString("base64url"),
              purpose: input.spec.purpose,
              signingSecretKey: null,
              maxBodyBytes: WEBHOOK_BODY_DEFAULT_BYTES,
              maxRequestsPerHour:
                input.spec.maxRequestsPerHour ?? WEBHOOK_RATE_DEFAULT_PER_HOUR,
              requestCount: 0,
            });
          }
        });
        return await this.get(id);
      } catch (error) {
        if (
          uniqueViolation(error) === "trigger_name_live_index" &&
          attempt < 5
        ) {
          continue;
        }
        throw error;
      }
    }
  }

  async deleteForIntegration(integrationId: string): Promise<void> {
    await this.deps.database
      .update(triggerTable)
      .set({ deletedAt: new Date(), nextRunAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(triggerTable.integrationId, integrationId),
          isNull(triggerTable.deletedAt),
        ),
      );
  }

  async forIntegrations(integrationIds: string[]) {
    if (integrationIds.length === 0) return [];
    return this.deps.database
      .select({
        id: triggerTable.id,
        integrationId: triggerTable.integrationId,
        integrationHandler: triggerTable.integrationHandler,
        pausedAt: triggerTable.pausedAt,
        lastRunAt: triggerTable.lastRunAt,
        lastRunStatus: triggerTable.lastRunStatus,
        webhook: {
          token: webhookTable.token,
          maxRequestsPerHour: webhookTable.maxRequestsPerHour,
        },
      })
      .from(triggerTable)
      .leftJoin(webhookTable, eq(webhookTable.triggerId, triggerTable.id))
      .where(
        and(
          inArray(triggerTable.integrationId, integrationIds),
          isNull(triggerTable.deletedAt),
        ),
      )
      .orderBy(asc(triggerTable.name));
  }

  async delete(
    id: string,
    actor: ScopeActor | null = null,
  ): Promise<Result<void, TriggerError>> {
    return this.deps.database.transaction(async (tx) => {
      const [deleted] = await tx
        .update(triggerTable)
        .set({ deletedAt: new Date(), nextRunAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(triggerTable.id, id),
            isNull(triggerTable.deletedAt),
            isNull(triggerTable.integrationId),
          ),
        )
        .returning({ id: triggerTable.id, name: triggerTable.name });
      if (deleted === undefined) return err({ type: "TRIGGER_NOT_FOUND" });
      await removeTriggerGrants(tx, deleted, actor);
      return ok(undefined);
    });
  }

  async resetState(id: string): Promise<Result<Trigger, TriggerError>> {
    await this.deps.database
      .update(triggerTable)
      .set({ state: null, updatedAt: new Date() })
      .where(and(eq(triggerTable.id, id), isNull(triggerTable.deletedAt)));
    return this.get(id);
  }

  async runs(
    triggerId: string,
    limit: number,
    before?: TriggerRunCursor,
  ): Promise<TriggerRunRow[]> {
    const beforeTime =
      before === undefined
        ? undefined
        : sql`coalesce((select ${triggerRunTable.startedAt} from ${triggerRunTable} where ${triggerRunTable.id} = ${before.id} and ${triggerRunTable.triggerId} = ${triggerId}), ${before.startedAt.toISOString()}::timestamp)`;
    return this.deps.database
      .select()
      .from(triggerRunTable)
      .where(
        and(
          eq(triggerRunTable.triggerId, triggerId),
          before === undefined || beforeTime === undefined
            ? undefined
            : or(
                lt(triggerRunTable.startedAt, beforeTime),
                and(
                  eq(triggerRunTable.startedAt, beforeTime),
                  lt(triggerRunTable.id, before.id),
                ),
              ),
        ),
      )
      .orderBy(desc(triggerRunTable.startedAt), desc(triggerRunTable.id))
      .limit(limit);
  }

  async run(runId: string): Promise<Result<TriggerRunRow, TriggerError>> {
    const [row] = await this.deps.database
      .select()
      .from(triggerRunTable)
      .where(eq(triggerRunTable.id, runId));
    return row === undefined ? err({ type: "RUN_NOT_FOUND" }) : ok(row);
  }

  async due(now: Date): Promise<Trigger[]> {
    const rows = await this.deps.database
      .select()
      .from(triggerTable)
      .where(
        and(
          lte(triggerTable.nextRunAt, now),
          isNull(triggerTable.pausedAt),
          isNull(triggerTable.deletedAt),
        ),
      )
      .orderBy(asc(triggerTable.nextRunAt));
    return this.#withDetails(rows);
  }

  async nearestRun(): Promise<Date | undefined> {
    const [row] = await this.deps.database
      .select({ next: triggerTable.nextRunAt })
      .from(triggerTable)
      .where(
        and(
          isNotNull(triggerTable.nextRunAt),
          isNull(triggerTable.pausedAt),
          isNull(triggerTable.deletedAt),
        ),
      )
      .orderBy(asc(triggerTable.nextRunAt))
      .limit(1);
    return row?.next ?? undefined;
  }

  async advance(
    trigger: Trigger,
    scheduledFor: Date,
    now: Date,
  ): Promise<boolean> {
    if (trigger.schedule === null) return false;
    return this.deps.database.transaction(async (tx) => {
      const [row] = await tx
        .select({
          schedule: triggerTable.schedule,
          nextRunAt: triggerTable.nextRunAt,
        })
        .from(triggerTable)
        .where(eq(triggerTable.id, trigger.id))
        .for("update");
      if (
        row === undefined ||
        row.schedule === null ||
        row.nextRunAt?.getTime() !== scheduledFor.getTime()
      ) {
        return false;
      }
      let nextRunAt: Date | null;
      if (row.schedule.type === "once") {
        const runAt = Date.parse(row.schedule.runAt);
        nextRunAt =
          runAt > scheduledFor.getTime()
            ? new Date(Math.max(runAt, now.getTime()))
            : null;
      } else {
        nextRunAt = nextRunAfter(row.schedule, now);
      }
      await tx
        .update(triggerTable)
        .set({ nextRunAt })
        .where(eq(triggerTable.id, trigger.id));
      return true;
    });
  }

  async fire(
    trigger: Trigger,
    event: HandlerEvent,
    runKey: string,
    options: { skipWhenBusy?: boolean } = {},
  ): Promise<TriggerRunRow> {
    const existing = await this.#runByKey(trigger.id, runKey);
    if (existing !== undefined) {
      return existing.status === "pending"
        ? this.#deliver(trigger, existing)
        : existing;
    }
    const storedEvent = eventForStorage(event);
    if (options.skipWhenBusy === true && (await this.#busy(trigger))) {
      return this.#record(trigger, {
        runKey,
        event: storedEvent,
        status: "skipped",
        messages: [],
        newState: null,
        error: null,
        log: [],
        finishedAt: new Date(),
      });
    }
    let computed: Computed;
    try {
      computed = await this.#compute(trigger, event, {
        handler: trigger.handler,
        dryRun: false,
      });
    } catch {
      this.deps.logger.error(
        { triggerId: trigger.id },
        "A trigger run failed in the server",
      );
      computed = {
        messages: [],
        newState: undefined,
        error: "The server could not run the trigger. Try again later.",
        log: [],
        response: null,
      };
    }
    if (computed.error !== null) {
      const run = await this.#record(trigger, {
        runKey,
        event: storedEvent,
        status: "failed",
        messages: [],
        newState: null,
        error: computed.error,
        log: computed.log,
        finishedAt: new Date(),
      });
      await this.#reportFailure(trigger, run, event);
      return run;
    }
    let run: TriggerRunRow;
    try {
      run = await this.#record(trigger, {
        runKey,
        event: storedEvent,
        status: "pending",
        messages: computed.messages,
        newState:
          computed.newState === undefined
            ? null
            : { value: computed.newState.value },
        error: null,
        log: computed.log,
        response: computed.response,
        finishedAt: null,
      });
    } catch {
      this.deps.logger.error(
        { triggerId: trigger.id },
        "A trigger run could not be stored",
      );
      const failed = await this.#record(trigger, {
        runKey,
        event: storedEvent,
        status: "failed",
        messages: [],
        newState: null,
        error:
          "The run could not be stored, for example because its messages or log are too large.",
        log: [],
        finishedAt: new Date(),
      });
      await this.#reportFailure(trigger, failed, event);
      return failed;
    }
    return this.#deliver(trigger, run);
  }

  async dryRun(
    trigger: Trigger,
    options: {
      handler?: string | undefined;
      request?: HandlerRequest | undefined;
    } = {},
    now = new Date(),
  ): Promise<TriggerTestDto> {
    const event: HandlerEvent =
      trigger.kind === "webhook"
        ? {
            type: "webhook",
            time: now.toISOString(),
            request: options.request ?? {
              id: "test",
              method: "POST",
              query: "",
              headers: [["content-type", "application/json"]],
              body: new TextEncoder().encode("{}"),
            },
          }
        : {
            type: "schedule",
            time: now.toISOString(),
            scheduledFor: now.toISOString(),
          };
    const computed = await this.#compute(trigger, event, {
      handler: options.handler ?? trigger.handler,
      dryRun: true,
    });
    return {
      messages: computed.messages,
      response: computed.response,
      newState: redactJson(computed.newState?.value ?? null, (text) =>
        this.redact(text),
      ),
      error: computed.error,
      log: computed.log,
    };
  }

  redact(text: string): string {
    return this.deps.secrets.redactor.redact(text);
  }

  async #compute(
    trigger: Trigger,
    event: HandlerEvent,
    options: { handler: string | null; dryRun: boolean },
  ): Promise<Computed> {
    if (trigger.integration !== null) {
      return this.#computeInbound(
        trigger,
        trigger.integration,
        event,
        options.dryRun,
      );
    }
    const addresses = trigger.targets.map((agent) => agent.address);
    if (options.handler === null) {
      const log: TriggerLogEntry[] = [];
      const messages = this.#dropArchived(
        trigger,
        addresses.map((to) => ({ to, text: trigger.message ?? "" })),
        log,
      );
      return {
        messages,
        newState: undefined,
        response: null,
        error: null,
        log,
      };
    }
    const { secrets, signingSecret, leftOut } =
      await this.deps.secrets.resolveForTrigger(trigger.id);
    const outcome = await runHandler(
      options.handler,
      event,
      {
        name: trigger.name,
        targets: addresses,
        state: trigger.state,
        secrets,
        signingSecret,
      },
      {
        allowedHosts: trigger.allowedHosts,
        redact: (text) => this.redact(text),
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
    );
    const log: TriggerLogEntry[] = [
      ...leftOut.map((key) => ({ type: "secret left out" as const, key })),
      ...outcome.log,
    ];
    if (outcome.type === "error") {
      return {
        messages: [],
        newState: undefined,
        response: null,
        error: outcome.message,
        log,
      };
    }
    const messages: TriggerMessage[] = [];
    for (const message of outcome.messages) {
      if (message.to === undefined) {
        messages.push(...addresses.map((to) => ({ to, text: message.text })));
      } else if (addresses.includes(normalizeAgentRef(message.to))) {
        messages.push({
          to: normalizeAgentRef(message.to),
          text: message.text,
        });
      } else {
        return {
          messages: [],
          newState: undefined,
          response: null,
          error: this.redact(
            `The handler sent a message to "${message.to.slice(0, 200)}", which is not a target of this trigger. Targets: ${addresses.join(", ")}.`,
          ),
          log,
        };
      }
    }
    const redacted = messages.map((message) => ({
      to: message.to,
      text: this.redact(message.text),
    }));
    return {
      messages: this.#dropArchived(trigger, redacted, log),
      newState: outcome.state,
      response: outcome.response,
      error: null,
      log,
    };
  }

  async #computeInbound(
    trigger: Trigger,
    integration: TriggerIntegration,
    event: HandlerEvent,
    dryRun: boolean,
  ): Promise<Computed> {
    const failed = (error: string, log: TriggerLogEntry[] = []): Computed => ({
      messages: [],
      newState: undefined,
      response: null,
      error,
      log,
    });
    const kind = this.deps.integrationKinds.find(
      (item) => item.kind === integration.kind,
    );
    const spec = kind?.handlers.find(
      (item) => item.name === trigger.integrationHandler,
    );
    if (kind === undefined || spec === undefined) {
      return failed(
        `The server has no ${integration.kind} integration handler named ${trigger.integrationHandler ?? ""}.`,
      );
    }
    const credential = await this.deps.integrations.credential(integration);
    if (credential.isErr()) return failed(credential.error);
    const signingSecret =
      this.deps.integrations.signingSecretValue(integration);
    const { token, account } = credential.value;
    const outcome = await callHandle(
      spec.source,
      event,
      {
        kind: integration.kind,
        credential: token,
        config: this.deps.integrations.configOf(integration),
        ...(account === undefined ? {} : { account }),
        ...(signingSecret === undefined ? {} : { signingSecret }),
        state: trigger.state ?? null,
      },
      "handle(event, integration)",
      {
        allowedHosts: this.deps.integrations.allowedHosts(integration),
        redact: (text) => this.redact(text),
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
      parseInboundResult,
    );
    if (outcome.type === "error") return failed(outcome.message, outcome.log);
    const log = outcome.log;
    const { routingKey } = outcome.value;
    let target: TriggerIntegration | undefined = integration;
    if (routingKey !== undefined && outcome.value.events.length > 0) {
      const found = await this.deps.integrations.routeTarget(
        integration,
        routingKey,
      );
      target = found.type === "found" ? found.integration : undefined;
      if (found.type !== "found") {
        log.push({
          type: "no integration",
          routingKey: this.redact(routingKey),
          reason: found.type,
        });
      }
    }
    const routed =
      target === undefined
        ? []
        : await this.deps.integrations.route(target, outcome.value.events, {
            dryRun,
          });
    const redactJsonValue = <T>(value: T): T =>
      JSON.parse(this.redact(JSON.stringify(value))) as T;
    const messages: TriggerMessage[] = [];
    for (const { event, route, agent, human, lookup } of routed) {
      if (lookup?.type === "linked") {
        log.push({
          type: "linked by email",
          externalUserId: this.redact(event.externalUser.id),
          name: lookup.name,
        });
      }
      if (route.type !== "unknown sender" && lookup?.type === "failed") {
        log.push({
          type: "email lookup failed",
          externalUserId: this.redact(event.externalUser.id),
          error: this.redact(lookup.error).slice(0, 500),
        });
      }
      if (route.type === "unknown sender") {
        log.push({
          type: "unknown sender",
          externalUserId: this.redact(event.externalUser.id),
          ...(event.externalUser.handle === undefined
            ? {}
            : { handle: this.redact(event.externalUser.handle) }),
          objectRef: this.redact(event.objectRef),
          ...(lookup === undefined || lookup.type === "linked"
            ? {}
            : { lookup: lookup.type }),
          ...(lookup?.type === "failed"
            ? { error: this.redact(lookup.error).slice(0, 500) }
            : {}),
        });
        continue;
      }
      if (route.type === "not owned") {
        log.push({
          type: "not owned",
          objectRef: this.redact(event.objectRef),
        });
        continue;
      }
      if (route.type === "no receiver" || agent === undefined) {
        log.push({
          type: "no receiver",
          objectRef: this.redact(event.objectRef),
        });
        continue;
      }
      if (agent.archivedAt !== null) {
        log.push({ type: "dropped", to: agent.address, reason: "archived" });
        continue;
      }
      const {
        text,
        ownedOnly: _ownedOnly,
        ancestorRefs: _ancestorRefs,
        ...external
      } = event;
      messages.push({
        to: agent.address,
        agentId: agent.id,
        ...(target === undefined || target.id === integration.id
          ? {}
          : { integrationId: target.id }),
        text: this.redact(text),
        external: {
          ...redactJsonValue(external),
          ...(human === undefined ? {} : { human }),
        },
      });
    }
    if (outcome.value.signingSecret !== undefined && dryRun) {
      log.push({ type: "signing secret", outcome: "not recorded in a test" });
    } else if (outcome.value.signingSecret !== undefined) {
      const recorded = await this.deps.integrations.recordSigningSecret(
        integration,
        outcome.value.signingSecret,
      );
      if (recorded.isErr()) return failed(recorded.error, log);
      log.push({ type: "signing secret", ...recorded.value });
    }
    return {
      messages,
      newState: outcome.value.state,
      response: outcome.value.response,
      error: null,
      log,
    };
  }

  #dropArchived(
    trigger: Trigger,
    messages: TriggerMessage[],
    log: TriggerLogEntry[],
  ): TriggerMessage[] {
    const archived = new Set(
      trigger.targets
        .filter((agent) => agent.archivedAt !== null)
        .map((agent) => agent.address),
    );
    return messages.filter((message) => {
      if (!archived.has(message.to)) return true;
      log.push({ type: "dropped", to: message.to, reason: "archived" });
      return false;
    });
  }

  async #busy(trigger: Trigger): Promise<boolean> {
    for (const agent of trigger.targets) {
      if (agent.archivedAt !== null) continue;
      const queued = await this.deps.desks.queued(agent.id);
      if (
        queued.isOk() &&
        queued.value.some(
          (item) =>
            item.data?.from.type === "trigger" &&
            item.data.from.triggerId === trigger.id,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  async #deliver(trigger: Trigger, run: TriggerRunRow): Promise<TriggerRunRow> {
    const log = [...run.log];
    for (const [index, message] of run.messages.entries()) {
      const agent =
        message.agentId === undefined
          ? trigger.targets.find((target) => target.address === message.to)
          : { id: message.agentId };
      if (agent === undefined) {
        log.push({ type: "dropped", to: message.to, reason: "not a target" });
        continue;
      }
      const sent = await this.deps.desks.send(agent.id, {
        content: this.#content(trigger, run, message.text),
        requestId: `trigger:${run.id}:${String(index)}`,
        from:
          message.external === undefined || trigger.integration === null
            ? { type: "trigger", triggerId: trigger.id, name: trigger.name }
            : {
                type: "external",
                integrationId: message.integrationId ?? trigger.integration.id,
                triggerId: trigger.id,
                kind: trigger.integration.kind,
                externalUser: message.external.externalUser,
                objectRef: message.external.objectRef,
                eventKind: message.external.kind,
                ...(message.external.human === undefined
                  ? {}
                  : { human: message.external.human }),
              },
      });
      if (sent.isErr()) {
        if (sent.error.type === "AGENT_ARCHIVED") {
          log.push({ type: "dropped", to: message.to, reason: "archived" });
          continue;
        }
        if (sent.error.type === "AGENT_NOT_FOUND") {
          log.push({ type: "dropped", to: message.to, reason: "not found" });
          continue;
        }
        this.deps.logger.warn(
          { triggerId: trigger.id, runId: run.id, error: sent.error },
          "Could not deliver a trigger message; the next tick tries again",
        );
        return run;
      }
    }
    const status: TriggerRunStatus =
      run.messages.length === 0 ? "empty" : "delivered";
    const finishedAt = new Date();
    const newState = run.newState as { value: unknown } | null;
    await this.deps.database
      .update(triggerTable)
      .set({
        ...(newState === null ? {} : { state: newState.value }),
        failing: false,
        lastRunAt: finishedAt,
        lastRunStatus: status,
      })
      .where(eq(triggerTable.id, trigger.id));
    const [updated] = await this.deps.database
      .update(triggerRunTable)
      .set({ status, log, finishedAt })
      .where(eq(triggerRunTable.id, run.id))
      .returning();
    return updated ?? run;
  }

  #content(trigger: Trigger, run: TriggerRunRow, text: string): string {
    const requestId = webhookRequestId(run.event);
    if (
      trigger.kind !== "webhook" ||
      trigger.integrationId !== null ||
      requestId === undefined
    ) {
      return text;
    }
    return untrustedMessage({
      purpose: trigger.webhook?.purpose ?? "",
      requestId,
      text,
    });
  }

  async #reportFailure(
    trigger: Trigger,
    run: TriggerRunRow,
    event: HandlerEvent,
  ): Promise<void> {
    const [claimed] = await this.deps.database
      .update(triggerTable)
      .set({ failing: true })
      .where(
        and(eq(triggerTable.id, trigger.id), eq(triggerTable.failing, false)),
      )
      .returning({ id: triggerTable.id });
    if (claimed === undefined) return;
    const text =
      trigger.integration !== null
        ? [
            `The ${trigger.integration.kind} integration handler ${trigger.integrationHandler ?? ""} failed: ${run.error ?? ""}`,
            `Run ID: ${run.id}. Later failures in a row are not reported. The handler is part of the server; tell the user if this keeps failing.`,
          ].join("\n")
        : [
            `The handler of trigger ${trigger.name} failed: ${run.error ?? ""}`,
            `Run ID: ${run.id}. Later failures in a row are not reported. Read the run with get_trigger_run, try a fix with test_trigger and save it with update_trigger.${trigger.schedule?.type === "once" ? " A one-off trigger runs again when you resume it with update_trigger (paused: false)." : ""}`,
          ].join("\n");
    const content =
      event.type === "webhook" &&
      !isNotionVerification(trigger, event.request.body)
        ? `${text}\n\n${untrustedMessage({
            purpose: "",
            requestId: event.request.id,
            text: this.redact(formatRequest(event.request)),
          })}`
        : text;
    for (const agent of trigger.targets) {
      if (agent.archivedAt !== null) continue;
      const sent = await this.deps.desks.send(agent.id, {
        content,
        requestId: `trigger:${run.id}:failure`,
        from: { type: "trigger", triggerId: trigger.id, name: trigger.name },
      });
      if (sent.isErr()) {
        this.deps.logger.warn(
          { triggerId: trigger.id, error: sent.error },
          "Could not report a trigger failure",
        );
      }
    }
  }

  async #record(
    trigger: Trigger,
    values: Omit<typeof triggerRunTable.$inferInsert, "id" | "triggerId">,
  ): Promise<TriggerRunRow> {
    const id = randomUUID();
    const inserted = await this.deps.database
      .insert(triggerRunTable)
      .values({ id, triggerId: trigger.id, ...values })
      .onConflictDoNothing()
      .returning();
    const run =
      inserted[0] ?? (await this.#runByKey(trigger.id, values.runKey));
    if (run === undefined) throw new Error("The trigger run is missing");
    if (inserted[0] !== undefined && run.status !== "pending") {
      await this.deps.database
        .update(triggerTable)
        .set({ lastRunAt: new Date(), lastRunStatus: run.status })
        .where(eq(triggerTable.id, trigger.id));
    }
    return run;
  }

  async #runByKey(
    triggerId: string,
    runKey: string,
  ): Promise<TriggerRunRow | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(triggerRunTable)
      .where(
        and(
          eq(triggerRunTable.triggerId, triggerId),
          eq(triggerRunTable.runKey, runKey),
        ),
      );
    return row;
  }

  async #boundSigningSecret(
    triggerId: string,
    key: string | null | undefined,
  ): Promise<string | undefined> {
    if (key === null || key === undefined) return undefined;
    const [row] = await this.deps.database
      .select({ id: secretTable.id })
      .from(secretTriggerTable)
      .innerJoin(secretTable, eq(secretTable.id, secretTriggerTable.secretId))
      .where(
        and(
          eq(secretTriggerTable.triggerId, triggerId),
          eq(secretTable.key, key),
        ),
      );
    return row?.id;
  }

  async #signingSecret(
    ownerAgentId: string | null,
    name: string,
    choice: SigningSecretChoice | undefined,
    boundId: string | undefined,
  ): Promise<Result<SigningPlan | undefined, TriggerError>> {
    if (choice === undefined || choice.type === "none") return ok(undefined);
    const { secrets } = this.deps;
    if (choice.type === "existing") {
      const found = await secrets.find(choice.key);
      if (found.isErr())
        return err({ type: "SECRET_NOT_FOUND", data: { key: choice.key } });
      const bound = { id: found.value.id, key: choice.key };
      if (ownerAgentId === null) return ok(bound);
      const allowed = await secrets.authorize(
        { kind: "agent", id: ownerAgentId },
        found.value.id,
      );
      return allowed.isOk()
        ? ok(bound)
        : err({ type: "SECRET_NOT_GRANTED", data: { key: choice.key } });
    }
    const value =
      choice.type === "generate"
        ? randomBytes(32).toString("base64url")
        : choice.type === "record"
          ? choice.value
          : undefined;
    if (
      value !== undefined &&
      (value.length < SECRET_VALUE_MIN_LENGTH ||
        value.length > SECRET_VALUE_MAX_LENGTH)
    )
      return err({ type: "INVALID_SECRET_VALUE" });
    const key = choice.key ?? `webhook-${name}`;
    const [existing] = await this.deps.database
      .select({
        id: secretTable.id,
        declaredByAgentId: secretTable.declaredByAgentId,
      })
      .from(secretTable)
      .where(eq(secretTable.key, key));
    if (existing !== undefined) {
      if (existing.id !== boundId)
        return err({ type: "SECRET_KEY_TAKEN", data: { key } });
      if (
        ownerAgentId !== null &&
        value !== undefined &&
        !(await declarerControls(this.deps.database, existing, ownerAgentId))
      )
        return err({ type: "SECRET_KEY_TAKEN", data: { key } });
      return ok({ id: existing.id, key, value });
    }
    const description = `Signing secret of the webhook ${name}`;
    if (ownerAgentId === null)
      return ok({ id: randomUUID(), key, value, create: { description } });
    const [agent] = await this.deps.database
      .select({
        id: agentTable.id,
        name: agentTable.name,
        address: agentTable.address,
      })
      .from(agentTable)
      .where(eq(agentTable.id, ownerAgentId));
    if (agent === undefined) return err({ type: "AGENT_NOT_FOUND" });
    return ok({
      id: randomUUID(),
      key,
      value,
      create: { description, declarer: { kind: "agent", ...agent } },
    });
  }

  async #setSecrets(
    tx: Transaction,
    input: {
      triggerId: string;
      triggerName: string;
      ownerAgentId: string | null;
      secretIds: { id: string; key: string }[];
      signingKey: string | undefined;
      keepKeys?: string[];
      actor: TriggerCreator;
    },
  ): Promise<void> {
    if (input.ownerAgentId !== null) {
      await setGrants(tx, input.triggerId, input.secretIds, input.keepKeys);
      return;
    }
    const signing = input.secretIds.filter(
      (secret) => secret.key === input.signingKey,
    );
    const granted = input.secretIds.filter(
      (secret) => secret.key !== input.signingKey,
    );
    await setGrants(tx, input.triggerId, input.secretIds);
    await tx.delete(secretTriggerTable).where(
      and(
        eq(secretTriggerTable.triggerId, input.triggerId),
        ...(signing.length === 0
          ? []
          : [
              notInArray(
                secretTriggerTable.secretId,
                signing.map((secret) => secret.id),
              ),
            ]),
      ),
    );
    const actor: ScopeActor | null =
      input.actor.type === "user"
        ? { kind: "person", id: input.actor.userId, name: input.actor.name }
        : null;
    const recipient = {
      kind: "trigger" as const,
      id: input.triggerId,
      name: input.triggerName,
    };
    const existing = await tx
      .select({ secretId: secretGrantTable.secretId, key: secretTable.key })
      .from(secretGrantTable)
      .innerJoin(secretTable, eq(secretTable.id, secretGrantTable.secretId))
      .where(eq(secretGrantTable.triggerId, input.triggerId));
    for (const row of existing) {
      if (granted.some((secret) => secret.id === row.secretId)) continue;
      await tx
        .delete(secretGrantTable)
        .where(
          and(
            eq(secretGrantTable.triggerId, input.triggerId),
            eq(secretGrantTable.secretId, row.secretId),
          ),
        );
      await logGrant(tx, {
        resourceKind: "secret",
        resourceId: row.secretId,
        resourceName: row.key,
        recipient,
        change: "revoked",
        actor,
      });
    }
    for (const secret of granted) {
      if (existing.some((row) => row.secretId === secret.id)) continue;
      await tx.insert(secretGrantTable).values({
        secretId: secret.id,
        triggerId: input.triggerId,
        grantedBy: actor,
      });
      await logGrant(tx, {
        resourceKind: "secret",
        resourceId: secret.id,
        resourceName: secret.key,
        recipient,
        change: "granted",
        actor,
      });
    }
  }

  async #check(
    ownerAgentId: string | null,
    input: TriggerInput,
    now: Date,
    scheduleChanged: boolean,
    options: { targetsChanged?: boolean } = { targetsChanged: true },
  ): Promise<
    Result<
      {
        nextRunAt: Date | null;
        hosts: string[];
        secretIds: { id: string; key: string }[];
      },
      TriggerError
    >
  > {
    const hasMessage = input.message !== null && input.message.trim() !== "";
    const hasHandler = input.handler !== null && input.handler.trim() !== "";
    if (input.kind === "webhook" && !hasHandler) {
      return err({ type: "HANDLER_REQUIRED" });
    }
    // Compares two booleans for input validation, not a secret.
    // bearer:disable javascript_lang_observable_timing
    if (hasMessage === hasHandler) return err({ type: "MESSAGE_OR_HANDLER" });
    if (hasHandler && input.handler !== null) {
      const problem = await checkHandler(input.handler);
      if (problem !== undefined) {
        return err({ type: "INVALID_HANDLER", data: { message: problem } });
      }
    }
    let nextRunAt: Date | null = null;
    if (input.kind === "webhook") {
      if (input.webhook === null) {
        return err({
          type: "INVALID_WEBHOOK",
          data: { message: "A webhook needs its settings." },
        });
      }
    } else {
      if (input.schedule === null) {
        return err({
          type: "INVALID_SCHEDULE",
          data: { message: "A schedule trigger needs a schedule." },
        });
      }
      const schedule = checkSchedule(input.schedule);
      if (schedule.type === "INVALID_TIME_ZONE") return err(schedule);
      if (schedule.type === "INVALID_SCHEDULE") {
        return err({
          type: "INVALID_SCHEDULE",
          data: { message: schedule.message },
        });
      }
      nextRunAt = nextRunAfter(input.schedule, now);
      if (scheduleChanged && nextRunAt === null) {
        return err({ type: "RUN_AT_IN_PAST" });
      }
    }
    if (options.targetsChanged !== false) {
      const ids = unique(input.targetIds);
      if (ids.length === 0) return err({ type: "AGENT_NOT_FOUND" });
      const agents = await this.deps.database
        .select()
        .from(agentTable)
        .where(inArray(agentTable.id, ids));
      if (agents.length !== ids.length) return err({ type: "AGENT_NOT_FOUND" });
      if (agents.some((agent) => agent.archivedAt !== null)) {
        return err({ type: "AGENT_ARCHIVED" });
      }
    }
    const hosts: string[] = [];
    for (const host of unique(input.allowedHosts)) {
      const checkedHost = checkHost(host);
      if (checkedHost === undefined) {
        return err({ type: "INVALID_HOST", data: { host } });
      }
      hosts.push(checkedHost);
    }
    const secretIds: { id: string; key: string }[] = [];
    for (const key of unique(input.secretKeys)) {
      const secret = await this.deps.secrets.find(key);
      if (secret.isErr()) {
        return err({ type: "SECRET_NOT_FOUND", data: { key } });
      }
      if (ownerAgentId !== null) {
        const allowed = await this.deps.secrets.authorize(
          { kind: "agent", id: ownerAgentId },
          secret.value.id,
        );
        if (allowed.isErr()) {
          return err({ type: "SECRET_NOT_GRANTED", data: { key } });
        }
      }
      secretIds.push({ id: secret.value.id, key });
    }
    return ok({ nextRunAt, hosts: unique(hosts), secretIds });
  }

  async #one(
    row: TriggerRow | undefined,
  ): Promise<Result<Trigger, TriggerError>> {
    if (row === undefined) return err({ type: "TRIGGER_NOT_FOUND" });
    const [trigger] = await this.#withDetails([row]);
    return trigger === undefined
      ? err({ type: "TRIGGER_NOT_FOUND" })
      : ok(trigger);
  }

  async #withDetails(rows: TriggerRow[]): Promise<Trigger[]> {
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return [];
    const latestRuns = await this.deps.database
      .select({
        triggerId: triggerTable.id,
        error: sql<string | null>`(
          select ${triggerRunTable.error}
          from ${triggerRunTable}
          where ${triggerRunTable.triggerId} = ${triggerTable.id}
            and ${triggerRunTable.status} in ('failed', 'delivered', 'empty')
          order by ${triggerRunTable.startedAt} desc, ${triggerRunTable.id} desc
          limit 1
        )`,
      })
      .from(triggerTable)
      .where(inArray(triggerTable.id, ids));
    const errors = new Map(latestRuns.map((run) => [run.triggerId, run.error]));
    const targets = await this.deps.database
      .select({ triggerId: triggerTargetTable.triggerId, agent: agentTable })
      .from(triggerTargetTable)
      .innerJoin(agentTable, eq(agentTable.id, triggerTargetTable.agentId))
      .where(inArray(triggerTargetTable.triggerId, ids))
      .orderBy(asc(agentTable.name));
    const grants = await this.deps.secrets.triggerGrants(ids);
    const ownerIds = unique(
      rows.flatMap((row) =>
        row.ownerAgentId === null ? [] : [row.ownerAgentId],
      ),
    );
    const owners =
      ownerIds.length === 0
        ? []
        : await this.deps.database
            .select()
            .from(agentTable)
            .where(inArray(agentTable.id, ownerIds));
    const webhooks = await this.deps.database
      .select({ webhook: webhookTable })
      .from(webhookTable)
      .where(inArray(webhookTable.triggerId, ids));
    const signing =
      webhooks.length === 0
        ? []
        : await this.deps.database
            .select({
              triggerId: secretTriggerTable.triggerId,
              key: secretTable.key,
              valueSetAt: secretTable.valueSetAt,
            })
            .from(secretTriggerTable)
            .innerJoin(
              secretTable,
              eq(secretTable.id, secretTriggerTable.secretId),
            )
            .where(inArray(secretTriggerTable.triggerId, ids));
    const integrationIds = unique(
      rows.flatMap((row) =>
        row.integrationId === null ? [] : [row.integrationId],
      ),
    );
    const integrations =
      integrationIds.length === 0
        ? []
        : await this.deps.database
            .select({
              id: integrationTable.id,
              kind: integrationTable.kind,
              name: integrationTable.name,
              eventAgentId: integrationTable.eventAgentId,
              authMode: integrationTable.authMode,
              credentialCiphertext: integrationTable.credentialCiphertext,
              signingCiphertext: integrationTable.signingCiphertext,
              allowUnknownSenders: integrationTable.allowUnknownSenders,
              config: integrationTable.config,
            })
            .from(integrationTable)
            .where(inArray(integrationTable.id, integrationIds));
    const receiverIds = unique(
      integrations.flatMap((integration) => {
        const id = integration.eventAgentId;
        return id === null ? [] : [id];
      }),
    );
    const receivers =
      receiverIds.length === 0
        ? []
        : await this.deps.database
            .select()
            .from(agentTable)
            .where(inArray(agentTable.id, receiverIds));
    const receiverOf = (integration: TriggerIntegration): AgentRow[] => {
      const id = integration.eventAgentId;
      return receivers.filter((agent) => agent.id === id);
    };
    const ownerKeys = await this.deps.secrets.agentKeys(ownerIds);
    const unusable = new Map<string, string[]>();
    for (const row of rows) {
      if (row.ownerAgentId === null) continue;
      const signingKey = webhooks.find(
        (item) => item.webhook.triggerId === row.id,
      )?.webhook.signingSecretKey;
      const usable = ownerKeys.get(row.ownerAgentId);
      unusable.set(
        row.id,
        (grants.get(row.id) ?? []).filter(
          (key) => key !== signingKey && usable?.has(key) !== true,
        ),
      );
    }
    return rows.map((row) => ({
      ...row,
      owner: owners.find((agent) => agent.id === row.ownerAgentId) ?? null,
      unusableKeys: unusable.get(row.id) ?? [],
      lastRunError: errors.get(row.id) ?? null,
      integration:
        integrations.find((item) => item.id === row.integrationId) ?? null,
      webhook: (() => {
        const found = webhooks.find(
          (item) => item.webhook.triggerId === row.id,
        );
        return found === undefined
          ? null
          : {
              ...found.webhook,
              signingSecretSet: signing.some(
                (grant) =>
                  grant.triggerId === row.id &&
                  grant.key === found.webhook.signingSecretKey &&
                  grant.valueSetAt !== null,
              ),
            };
      })(),
      targets: (() => {
        const integration = integrations.find(
          (item) => item.id === row.integrationId,
        );
        return integration === undefined
          ? targets
              .filter((target) => target.triggerId === row.id)
              .map((target) => target.agent)
          : receiverOf(integration);
      })(),
      secretKeys: grants.get(row.id) ?? [],
    }));
  }
}

export function webhookUrl(origin: string, token: string): string {
  return `${origin.replace(/\/$/, "")}/api/webhooks/${token}`;
}

export function toWebhookDto(
  webhook: NonNullable<Trigger["webhook"]>,
  origin: string,
): WebhookDto {
  return {
    url: webhookUrl(origin, webhook.token),
    purpose: webhook.purpose,
    signingSecretKey: webhook.signingSecretKey,
    signingSecretSet: webhook.signingSecretSet,
    maxBodyBytes: webhook.maxBodyBytes,
    maxRequestsPerHour: webhook.maxRequestsPerHour,
    requestCount: webhook.requestCount,
    lastRequestAt: webhook.lastRequestAt,
  };
}

export function isDone(
  trigger: Pick<Trigger, "schedule" | "nextRunAt" | "lastRunStatus">,
): boolean {
  return (
    trigger.schedule?.type === "once" &&
    trigger.nextRunAt === null &&
    (trigger.lastRunStatus === "delivered" || trigger.lastRunStatus === "empty")
  );
}

export function toTriggerDto(
  trigger: Trigger,
  redact: (text: string) => string,
  origin: string,
): TriggerDto {
  return {
    id: trigger.id,
    owner:
      trigger.owner === null
        ? null
        : {
            agentId: trigger.owner.id,
            address: trigger.owner.address,
            name: trigger.owner.name,
            archived: trigger.owner.archivedAt !== null,
          },
    name: trigger.name,
    kind: trigger.kind,
    schedule: trigger.schedule,
    webhook:
      trigger.webhook === null ? null : toWebhookDto(trigger.webhook, origin),
    targets: trigger.targets.map((agent) => ({
      agentId: agent.id,
      address: agent.address,
      name: agent.name,
      archived: agent.archivedAt !== null,
    })),
    message: trigger.message,
    handler: trigger.handler,
    allowedHosts: trigger.allowedHosts,
    secretKeys: trigger.secretKeys,
    unusableKeys: trigger.unusableKeys,
    state: redactJson(trigger.state, redact),
    paused: trigger.pausedAt !== null,
    failing: trigger.failing,
    done: isDone(trigger),
    nextRunAt: trigger.nextRunAt,
    lastRunAt: trigger.lastRunAt,
    lastRunStatus: trigger.lastRunStatus,
    lastRunError:
      trigger.lastRunError === null ? null : redact(trigger.lastRunError),
    createdBy: trigger.createdBy,
    createdAt: trigger.createdAt,
  };
}

export function toTriggerRunDto(
  run: TriggerRunRow,
  redact: (text: string) => string,
): TriggerRunDto {
  const newState = run.newState as { value: unknown } | null;
  return {
    id: run.id,
    status: run.status,
    event: run.event,
    messages: run.messages,
    newState: redactJson(newState?.value ?? null, redact),
    error: run.error,
    log: run.log,
    response: run.response,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

export function triggerSummary(trigger: Trigger, origin: string) {
  return {
    id: trigger.id,
    name: trigger.name,
    kind: trigger.kind,
    ...(trigger.schedule === null
      ? {}
      : { rule: describeSchedule(trigger.schedule) }),
    ...(trigger.webhook === null
      ? {}
      : {
          webhook: {
            ...toWebhookDto(trigger.webhook, origin),
            lastRequestAt: trigger.webhook.lastRequestAt?.toISOString() ?? null,
          },
        }),
    targets: trigger.targets.map((agent) => `#${agent.address}`),
    belongsTo: trigger.owner === null ? "people" : `#${trigger.owner.address}`,
    sends: trigger.handler === null ? "message" : "handler",
    paused: trigger.pausedAt !== null,
    failing: trigger.failing,
    done: isDone(trigger),
    nextRunAt: trigger.nextRunAt?.toISOString() ?? null,
    lastRunAt: trigger.lastRunAt?.toISOString() ?? null,
    lastRunStatus: trigger.lastRunStatus,
    allowedHosts: trigger.allowedHosts,
    secrets: trigger.secretKeys,
  };
}

function redactJson(value: unknown, redact: (text: string) => string): unknown {
  if (value === null || value === undefined) return null;
  const text = redact(JSON.stringify(value));
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function uniqueViolation(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const { code, constraint } = cause as { code?: string; constraint?: string };
  return code === "23505" ? constraint : undefined;
}

type Transaction = Parameters<
  Parameters<Cradle["database"]["transaction"]>[0]
>[0];

async function setTargets(
  tx: Transaction,
  triggerId: string,
  agentIds: string[],
): Promise<void> {
  await tx
    .delete(triggerTargetTable)
    .where(eq(triggerTargetTable.triggerId, triggerId));
  await tx
    .insert(triggerTargetTable)
    .values(unique(agentIds).map((agentId) => ({ triggerId, agentId })));
}

class SecretGrantChanged extends Error {
  constructor(readonly key: string) {
    super("Secret grant changed");
  }
}

async function setGrants(
  tx: Transaction,
  triggerId: string,
  secretIds: { id: string; key: string }[],
  keepKeys: string[] = [],
): Promise<void> {
  if (secretIds.length > 0) {
    const rows = await tx
      .select({ id: secretTable.id, key: secretTable.key })
      .from(secretTable)
      .where(
        inArray(
          secretTable.key,
          secretIds.map((row) => row.key),
        ),
      )
      .orderBy(asc(secretTable.id))
      .for("share");
    for (const binding of secretIds) {
      const row = rows.find((candidate) => candidate.key === binding.key);
      if (row?.id !== binding.id) throw new SecretGrantChanged(binding.key);
    }
  }
  await tx
    .delete(secretTriggerTable)
    .where(
      and(
        eq(secretTriggerTable.triggerId, triggerId),
        notInArray(
          secretTriggerTable.secretId,
          tx
            .select({ id: secretTable.id })
            .from(secretTable)
            .where(inArray(secretTable.key, keepKeys)),
        ),
      ),
    );
  if (secretIds.length === 0) return;
  await tx
    .insert(secretTriggerTable)
    .values(secretIds.map(({ id: secretId }) => ({ secretId, triggerId })));
}

type Computed = {
  messages: TriggerMessage[];
  newState: { value: unknown } | undefined;
  response: TriggerResponse | null;
  error: string | null;
  log: TriggerLogEntry[];
};

type SigningSecret = { id: string; key: string };

type SigningPlan = SigningSecret & {
  value?: string | undefined;
  create?: {
    description: string;
    declarer?: ScopeActor & { kind: "agent" };
  };
};

function withSecret(
  secretIds: SigningSecret[],
  signing: SigningSecret | undefined,
): SigningSecret[] {
  return signing === undefined ||
    secretIds.some((secret) => secret.id === signing.id)
    ? secretIds
    : [...secretIds, signing];
}

function eventForStorage(event: HandlerEvent): unknown {
  if (event.type !== "webhook") return event;
  return {
    type: "webhook",
    time: event.time,
    requestId: event.request.id,
    method: event.request.method,
  };
}

function webhookRequestId(event: unknown): string | undefined {
  if (typeof event !== "object" || event === null) return undefined;
  const value = (event as { requestId?: unknown }).requestId;
  return typeof value === "string" ? value : undefined;
}
