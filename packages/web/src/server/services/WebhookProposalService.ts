import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  isNotNull,
  isNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { ScopeActor } from "@/definitions/scope.defn";
import type {
  PrivateSecretChanges,
  SigningSecretChoice,
  TriggerCreator,
  TriggerTestDto,
} from "@/definitions/trigger.defn";
import {
  type ProposalActivateInput,
  type ProposalApproveInput,
  type ProposalTestInput,
  HIDDEN_CHARACTER,
  WEBHOOK_PROPOSALS_PER_AGENT_MAX,
  type WebhookProposalConfig,
  type WebhookProposalDto,
  type WebhookTakeOverInput,
  type WebhookToReviewDto,
} from "@/definitions/webhookProposal.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookProposalTable } from "@/server/database/webhookProposal.schema";
import {
  type Decide,
  handlerSecretNames,
  privateHandlerNames,
  sameAgents,
  sharedHandlerKeys,
  type Trigger,
  type TriggerError,
  webhookUrl,
} from "@/server/services/TriggerService";
import { webhookVersion } from "@/server/services/webhookVersion";
import { sharedEnv } from "@/shared-env";

type Deps = Pick<Cradle, "database" | "triggers" | "desks" | "logger">;

export type WebhookProposalRow = typeof webhookProposalTable.$inferSelect;

export type ProposalDecisionError =
  | { type: "PROPOSAL_NOT_FOUND" }
  | { type: "PROPOSAL_DECIDED" }
  | { type: "PROPOSAL_CHANGED" }
  | { type: "PROPOSAL_OUTDATED" };

export type ProposalError =
  | ProposalDecisionError
  | { type: "SECRET_VALUE_REQUIRED"; data: { key: string } }
  | TriggerError;

export type ProposeError =
  | { type: "CHANGE_WAITING" }
  | { type: "NOT_TAKEN_OVER" }
  | { type: "NOTHING_CHANGES" }
  | { type: "TOO_MANY_PROPOSALS" }
  | { type: "HIDDEN_CHARACTERS" }
  | TriggerError;

const WITHDRAWN_KEPT_PER_AGENT = 20;

type Person = TriggerCreator & { type: "user" };

class ProposalRefused extends Error {
  constructor(readonly problem: ProposalDecisionError) {
    super(`The proposal was refused: ${problem.type}`);
    this.name = "ProposalRefused";
  }
}

export class WebhookProposalService {
  constructor(private readonly deps: Deps) {}

  async pending(agentId?: string): Promise<WebhookProposalRow[]> {
    return this.deps.database
      .select()
      .from(webhookProposalTable)
      .where(
        and(
          eq(webhookProposalTable.status, "pending"),
          agentId === undefined
            ? undefined
            : eq(webhookProposalTable.agentId, agentId),
        ),
      )
      .orderBy(asc(webhookProposalTable.updatedAt));
  }

  async pendingChange(
    webhookId: string,
  ): Promise<WebhookProposalRow | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(webhookProposalTable)
      .where(
        and(
          eq(webhookProposalTable.webhookId, webhookId),
          eq(webhookProposalTable.status, "pending"),
        ),
      );
    return row;
  }

  async toReview(): Promise<WebhookToReviewDto[]> {
    const { database } = this.deps;
    const [proposals, unreviewed] = await Promise.all([
      database
        .select({
          id: webhookProposalTable.id,
          kind: webhookProposalTable.kind,
          webhookId: webhookProposalTable.webhookId,
          baseVersion: webhookProposalTable.baseVersion,
          agentId: webhookProposalTable.agentId,
          name: sql<string>`${webhookProposalTable.config}->>'name'`,
        })
        .from(webhookProposalTable)
        .where(eq(webhookProposalTable.status, "pending"))
        .orderBy(asc(webhookProposalTable.updatedAt)),
      database
        .select({
          webhookId: triggerTable.id,
          name: triggerTable.name,
          agentId: triggerTable.ownerAgentId,
        })
        .from(triggerTable)
        .where(
          and(
            eq(triggerTable.kind, "webhook"),
            isNotNull(triggerTable.ownerAgentId),
            isNull(triggerTable.integrationId),
            isNull(triggerTable.deletedAt),
          ),
        )
        .orderBy(asc(triggerTable.name)),
    ]);
    return [
      ...(await Promise.all(
        proposals.map(async (row) => ({
          webhookId: row.webhookId ?? row.id,
          name: row.name,
          agentId: row.agentId,
          state:
            row.kind === "new"
              ? ("proposed" as const)
              : (await this.#outdated(database, row))
                ? ("outdated" as const)
                : ("change" as const),
        })),
      )),
      ...unreviewed.map((row) => ({ ...row, state: "unreviewed" as const })),
    ];
  }

  async review(webhookId: string): Promise<{
    proposal: WebhookProposalRow | null;
    approved: WebhookProposalRow | null;
  }> {
    const [pending, [own], [approved]] = await Promise.all([
      this.pendingChange(webhookId),
      this.deps.database
        .select()
        .from(webhookProposalTable)
        .where(eq(webhookProposalTable.id, webhookId)),
      this.deps.database
        .select()
        .from(webhookProposalTable)
        .where(
          and(
            eq(webhookProposalTable.webhookId, webhookId),
            eq(webhookProposalTable.status, "approved"),
          ),
        )
        .orderBy(desc(webhookProposalTable.decidedAt))
        .limit(1),
    ]);
    return { proposal: pending ?? own ?? null, approved: approved ?? null };
  }

  async toDto(row: WebhookProposalRow): Promise<WebhookProposalDto> {
    return {
      id: row.id,
      webhookId: row.webhookId,
      kind: row.kind,
      status: row.status,
      revision: row.revision,
      agentId: row.agentId,
      config: row.config,
      outdated:
        row.status === "pending" &&
        (await this.#outdated(this.deps.database, row)),
      proposedAt: row.updatedAt,
      decidedBy: row.decidedBy?.name ?? null,
      decidedAt: row.decidedAt,
      note: row.note,
    };
  }

  async proposeNew(
    agentId: string,
    requested: WebhookProposalConfig,
    id: string = randomUUID(),
  ): Promise<Result<WebhookProposalRow, ProposeError>> {
    const [replayed] = await this.deps.database
      .select()
      .from(webhookProposalTable)
      .where(eq(webhookProposalTable.id, id));
    if (replayed !== undefined) return ok(replayed);
    const handler = proposedHandler(requested.handler);
    if (handler.isErr()) return err(handler.error);
    const config = await this.#checked(
      { ...requested, handler: handler.value },
      undefined,
    );
    if (config.isErr()) return err(config.error);
    return this.#propose(agentId, {
      id,
      kind: "new",
      agentId,
      config: config.value,
      status: "pending",
    });
  }

  async proposeChange(
    agentId: string,
    webhookId: string,
    changes: {
      [K in keyof WebhookProposalConfig]?: WebhookProposalConfig[K] | undefined;
    },
  ): Promise<Result<WebhookProposalRow, ProposeError>> {
    const baseVersion = await webhookVersion(this.deps.database, webhookId);
    const found = await this.deps.triggers.get(webhookId);
    if (found.isErr()) return err(found.error);
    const trigger = found.value;
    if (
      baseVersion === undefined ||
      trigger.integrationId !== null ||
      !trigger.targets.some((target) => target.id === agentId)
    )
      return err({ type: "TRIGGER_NOT_FOUND" });
    if (trigger.ownerAgentId !== null) return err({ type: "NOT_TAKEN_OVER" });
    const current = webhookConfig(trigger);
    const handler =
      changes.handler === undefined || changes.handler === current.handler
        ? ok(current.handler)
        : proposedHandler(changes.handler);
    if (handler.isErr()) return err(handler.error);
    const config = await this.#checked(
      {
        name: changes.name ?? current.name,
        purpose: changes.purpose ?? current.purpose,
        targetIds: changes.targetIds ?? current.targetIds,
        handler: handler.value,
        allowedHosts: changes.allowedHosts ?? current.allowedHosts,
        maxBodyBytes: changes.maxBodyBytes ?? current.maxBodyBytes,
        maxRequestsPerHour:
          changes.maxRequestsPerHour ?? current.maxRequestsPerHour,
        secrets: changes.secrets ?? current.secrets,
        signingKey: changes.signingKey ?? current.signingKey,
      },
      trigger,
    );
    if (config.isErr()) return err(config.error);
    if (sameConfig(current, config.value))
      return err({ type: "NOTHING_CHANGES" });
    return this.#propose(agentId, {
      id: randomUUID(),
      kind: "change",
      webhookId,
      agentId,
      config: config.value,
      baseVersion,
      status: "pending",
    });
  }

  async withdraw(agentId: string, name: string): Promise<boolean> {
    const waiting = await this.pending(agentId);
    const names = await Promise.all(
      waiting.map(async (row) => {
        if (row.webhookId === null) return row.config.name;
        const trigger = await this.deps.triggers.get(row.webhookId);
        return trigger.isOk() ? trigger.value.name : row.config.name;
      }),
    );
    const row = waiting[names.indexOf(name)];
    if (row === undefined) return false;
    const waits = and(
      eq(webhookProposalTable.id, row.id),
      eq(webhookProposalTable.status, "pending"),
    );
    const now = new Date();
    const withdrawn =
      row.kind === "change"
        ? await this.deps.database
            .delete(webhookProposalTable)
            .where(waits)
            .returning({ id: webhookProposalTable.id })
        : await this.deps.database
            .update(webhookProposalTable)
            .set({ status: "withdrawn", decidedAt: now, updatedAt: now })
            .where(waits)
            .returning({ id: webhookProposalTable.id });
    if (row.kind === "new") await this.#dropOldWithdrawn(agentId);
    return withdrawn.length > 0;
  }

  async #dropOldWithdrawn(agentId: string): Promise<void> {
    const { database } = this.deps;
    const isWithdrawn = and(
      eq(webhookProposalTable.agentId, agentId),
      eq(webhookProposalTable.status, "withdrawn"),
    );
    await database
      .delete(webhookProposalTable)
      .where(
        and(
          isWithdrawn,
          notInArray(
            webhookProposalTable.id,
            database
              .select({ id: webhookProposalTable.id })
              .from(webhookProposalTable)
              .where(isWithdrawn)
              .orderBy(desc(webhookProposalTable.decidedAt))
              .limit(WITHDRAWN_KEPT_PER_AGENT),
          ),
        ),
      );
  }

  async activate(
    input: ProposalActivateInput,
    person: Person,
  ): Promise<Result<Trigger, ProposalError>> {
    const { proposalId, revision, ...fields } = input;
    const found = await this.#find(proposalId, "new");
    if (found.isErr()) return err(found.error);
    if (found.value.revision !== revision)
      return err({ type: "PROPOSAL_CHANGED" });
    const given = [
      ...fields.secretKeys,
      ...(fields.privateSecrets?.set.map(({ name }) => name) ?? []),
    ];
    const missing = found.value.config.secrets.find(
      ({ name }) => !given.includes(name),
    );
    if (missing !== undefined)
      return err({
        type: "SECRET_VALUE_REQUIRED",
        data: { key: missing.name },
      });
    const saved = await this.#deciding(() =>
      this.deps.triggers.create(
        { ...fields, kind: "webhook", schedule: null, message: null },
        person,
        {
          id: proposalId,
          decide: this.#decide(proposalId, revision, person, proposalId),
        },
      ),
    );
    if (saved.isOk())
      await this.#report(
        found.value,
        person,
        `Activated the webhook ${saved.value.name} that you proposed${
          saved.value.pausedAt === null ? "" : ", paused for now"
        }. Its address is ${webhookUrl(sharedEnv.ORIGIN, saved.value.webhook?.token ?? "")}. A person registers it with the service. The settings can differ from your proposal; read them with get_webhook if it wakes you.`,
      );
    return saved;
  }

  async approve(
    input: ProposalApproveInput,
    person: Person,
  ): Promise<Result<Trigger, ProposalError>> {
    const found = await this.#find(input.proposalId, "change");
    if (found.isErr()) return err(found.error);
    const { config, webhookId } = found.value;
    if (webhookId === null) return err({ type: "PROPOSAL_NOT_FOUND" });
    if (found.value.revision !== input.revision)
      return err({ type: "PROPOSAL_CHANGED" });
    const trigger = await this.deps.triggers.get(webhookId);
    if (trigger.isErr()) return err(trigger.error);
    const current = trigger.value;
    const secrets = approvedSecrets(current, config, input);
    if (secrets.isErr()) return err(secrets.error);
    const signing = approvedSigning(current, config, input.signingSecret);
    if (signing.isErr()) return err(signing.error);
    const saved = await this.#deciding(() =>
      this.deps.triggers.update(
        webhookId,
        {
          name: config.name,
          handler: config.handler,
          allowedHosts: config.allowedHosts,
          webhook: {
            purpose: config.purpose,
            maxBodyBytes: config.maxBodyBytes,
            maxRequestsPerHour: config.maxRequestsPerHour,
            ...(signing.value === undefined
              ? {}
              : { signingSecret: signing.value }),
          },
          ...(sameAgents(config.targetIds, current)
            ? {}
            : { targetIds: config.targetIds }),
          ...secrets.value,
        },
        {
          actor: person,
          decide: this.#decide(
            input.proposalId,
            input.revision,
            person,
            webhookId,
          ),
        },
      ),
    );
    if (saved.isOk())
      await this.#report(
        found.value,
        person,
        `Approved your change to the webhook ${saved.value.name}. It is in use now.`,
      );
    return saved;
  }

  async reject(
    input: { proposalId: string; revision: number; note: string },
    person: Person,
  ): Promise<Result<void, ProposalError>> {
    const found = await this.#find(input.proposalId);
    if (found.isErr()) return err(found.error);
    const row = found.value;
    try {
      await this.deps.database.transaction(async (tx) => {
        await this.#lock(tx, input.proposalId, input.revision);
        await tx
          .update(webhookProposalTable)
          .set({
            status: "rejected",
            decidedBy: personOf(person),
            decidedAt: new Date(),
            note: input.note === "" ? null : input.note,
          })
          .where(eq(webhookProposalTable.id, input.proposalId));
      });
    } catch (error) {
      if (error instanceof ProposalRefused) return err(error.problem);
      throw error;
    }
    await this.#report(
      row,
      person,
      `Rejected your ${row.kind === "new" ? "proposal for the webhook" : "proposed change to the webhook"} ${row.config.name}.${
        input.note === "" ? "" : ` Note: ${input.note}`
      }`,
    );
    return ok(undefined);
  }

  async takeOver(
    input: WebhookTakeOverInput,
    person: Person,
  ): Promise<Result<Trigger, TriggerError>> {
    const { triggerId, ...fields } = input;
    const found = await this.deps.triggers.get(triggerId);
    if (found.isErr()) return err(found.error);
    const agentId = found.value.ownerAgentId;
    return this.deps.triggers.takeOver(
      triggerId,
      fields,
      person,
      async (tx, stage) => {
        if (stage === "before") return;
        const { signingSecret, ...settings } = fields.webhook;
        await tx.insert(webhookProposalTable).values({
          id: randomUUID(),
          kind: "takeover",
          webhookId: triggerId,
          agentId,
          config: {
            ...settings,
            name: fields.name,
            targetIds: fields.targetIds,
            handler: fields.handler,
            allowedHosts: fields.allowedHosts,
            secrets: [
              ...fields.secretKeys,
              ...(fields.privateSecrets?.set.map(({ name }) => name) ?? []),
            ].map((name) => ({ name, description: "" })),
            signingKey: signingSecret?.type !== "none",
          },
          status: "approved",
          decidedBy: personOf(person),
          decidedAt: new Date(),
        });
      },
    );
  }

  async test(
    input: ProposalTestInput,
  ): Promise<Result<TriggerTestDto, TriggerError>> {
    return this.deps.triggers.testWithoutSecrets(input);
  }

  async #checked(
    config: WebhookProposalConfig,
    current: Trigger | undefined,
  ): Promise<Result<WebhookProposalConfig, TriggerError>> {
    const { purpose, maxBodyBytes, maxRequestsPerHour } = config;
    const hosts = await this.deps.triggers.checkWebhook(
      { ...config, webhook: { purpose, maxBodyBytes, maxRequestsPerHour } },
      current,
    );
    return hosts.map((allowedHosts) => ({
      ...config,
      targetIds: [...new Set(config.targetIds)],
      allowedHosts,
    }));
  }

  async #propose(
    agentId: string,
    values: typeof webhookProposalTable.$inferInsert,
  ): Promise<Result<WebhookProposalRow, ProposeError>> {
    return this.deps.database.transaction(async (tx) => {
      const { webhookId } = values;
      if (webhookId != null) {
        const [live] = await tx
          .select({ id: triggerTable.id })
          .from(triggerTable)
          .where(
            and(eq(triggerTable.id, webhookId), isNull(triggerTable.deletedAt)),
          )
          .for("no key update");
        if (live === undefined) return err({ type: "TRIGGER_NOT_FOUND" });
      }
      await tx
        .select({ id: agentTable.id })
        .from(agentTable)
        .where(eq(agentTable.id, agentId))
        .for("no key update");
      const isPending = eq(webhookProposalTable.status, "pending");
      const [previous] = await tx
        .select()
        .from(webhookProposalTable)
        .where(
          and(
            isPending,
            webhookId == null
              ? and(
                  eq(webhookProposalTable.agentId, agentId),
                  eq(webhookProposalTable.kind, "new"),
                  sql`${webhookProposalTable.config}->>'name' = ${values.config.name}`,
                )
              : eq(webhookProposalTable.webhookId, webhookId),
          ),
        )
        .for("update");
      if (previous !== undefined) {
        if (previous.agentId !== agentId)
          return err({ type: "CHANGE_WAITING" });
        const [replaced] = await tx
          .update(webhookProposalTable)
          .set({
            config: values.config,
            baseVersion: values.baseVersion ?? null,
            revision: previous.revision + 1,
            updatedAt: new Date(),
          })
          .where(eq(webhookProposalTable.id, previous.id))
          .returning();
        if (replaced === undefined)
          throw new Error("The proposal was not replaced");
        return ok(replaced);
      }
      const waiting = await tx.$count(
        webhookProposalTable,
        and(isPending, eq(webhookProposalTable.agentId, agentId)),
      );
      if (waiting >= WEBHOOK_PROPOSALS_PER_AGENT_MAX)
        return err({ type: "TOO_MANY_PROPOSALS" });
      const [inserted] = await tx
        .insert(webhookProposalTable)
        .values(values)
        .returning();
      if (inserted === undefined)
        throw new Error("The proposal was not stored");
      return ok(inserted);
    });
  }

  async #find(
    id: string,
    kind?: WebhookProposalRow["kind"],
  ): Promise<Result<WebhookProposalRow, ProposalDecisionError>> {
    const [row] = await this.deps.database
      .select()
      .from(webhookProposalTable)
      .where(eq(webhookProposalTable.id, id));
    if (row === undefined || (kind !== undefined && row.kind !== kind))
      return err({ type: "PROPOSAL_NOT_FOUND" });
    return row.status === "pending"
      ? ok(row)
      : err({ type: "PROPOSAL_DECIDED" });
  }

  async #lock(
    tx: Transaction,
    id: string,
    revision: number,
  ): Promise<WebhookProposalRow> {
    const [row] = await tx
      .select()
      .from(webhookProposalTable)
      .where(eq(webhookProposalTable.id, id))
      .for("update");
    if (row === undefined)
      throw new ProposalRefused({ type: "PROPOSAL_NOT_FOUND" });
    if (row.status !== "pending")
      throw new ProposalRefused({ type: "PROPOSAL_DECIDED" });
    if (row.revision !== revision)
      throw new ProposalRefused({ type: "PROPOSAL_CHANGED" });
    return row;
  }

  #decide(
    id: string,
    revision: number,
    person: Person,
    webhookId: string,
  ): Decide {
    return async (tx, stage) => {
      if (stage === "before") {
        const row = await this.#lock(tx, id, revision);
        if (await this.#outdated(tx, row))
          throw new ProposalRefused({ type: "PROPOSAL_OUTDATED" });
        return;
      }
      await tx
        .update(webhookProposalTable)
        .set({
          status: "approved",
          webhookId,
          decidedBy: personOf(person),
          decidedAt: new Date(),
        })
        .where(eq(webhookProposalTable.id, id));
    };
  }

  async #deciding(
    save: () => Promise<Result<Trigger, TriggerError>>,
  ): Promise<Result<Trigger, ProposalError>> {
    try {
      return await save();
    } catch (error) {
      if (error instanceof ProposalRefused) return err(error.problem);
      throw error;
    }
  }

  async #outdated(
    database: Pick<Transaction, "select">,
    row: Pick<WebhookProposalRow, "kind" | "webhookId" | "baseVersion">,
  ): Promise<boolean> {
    return (
      row.kind === "change" &&
      row.webhookId !== null &&
      (await webhookVersion(database, row.webhookId)) !== row.baseVersion
    );
  }

  async #report(
    row: WebhookProposalRow,
    person: Person,
    content: string,
  ): Promise<void> {
    if (row.agentId === null) return;
    try {
      const sent = await this.deps.desks.send(row.agentId, {
        content,
        requestId: `webhook-proposal:${row.id}`,
        from: person,
      });
      if (sent.isErr() && sent.error.type !== "AGENT_ARCHIVED")
        this.deps.logger.warn(
          { proposalId: row.id, error: sent.error },
          "Could not report a webhook proposal decision",
        );
    } catch (error) {
      this.deps.logger.warn(
        { proposalId: row.id, error },
        "Could not report a webhook proposal decision",
      );
    }
  }
}

export function webhookConfig(trigger: Trigger): WebhookProposalConfig {
  return {
    name: trigger.name,
    purpose: trigger.webhook?.purpose ?? "",
    targetIds: trigger.targets.map((agent) => agent.id),
    handler: trigger.handler ?? "",
    allowedHosts: trigger.allowedHosts,
    maxBodyBytes: trigger.webhook?.maxBodyBytes ?? 0,
    maxRequestsPerHour: trigger.webhook?.maxRequestsPerHour ?? 0,
    secrets: handlerSecretNames(trigger).map((name) => ({
      name,
      description: "",
    })),
    signingKey: trigger.webhook?.signingState !== "unsigned",
  };
}

function proposedHandler(
  handler: string,
): Result<string, { type: "HIDDEN_CHARACTERS" }> {
  const code = handler.replaceAll("\r\n", "\n");
  return HIDDEN_CHARACTER.test(code)
    ? err({ type: "HIDDEN_CHARACTERS" })
    : ok(code);
}

function sameConfig(
  a: WebhookProposalConfig,
  b: WebhookProposalConfig,
): boolean {
  const key = (config: WebhookProposalConfig) =>
    JSON.stringify([
      config.name,
      config.purpose,
      config.targetIds.toSorted(),
      config.handler.trim(),
      config.allowedHosts.toSorted(),
      config.maxBodyBytes,
      config.maxRequestsPerHour,
      config.secrets.map((secret) => secret.name).toSorted(),
      config.signingKey,
    ]);
  return key(a) === key(b);
}

function approvedSecrets(
  trigger: Trigger,
  config: WebhookProposalConfig,
  input: Pick<ProposalApproveInput, "secretKeys" | "privateSecrets">,
): Result<
  { secretKeys?: string[]; privateSecrets: PrivateSecretChanges },
  ProposalError
> {
  const wanted = new Set(config.secrets.map((secret) => secret.name));
  const shared = sharedHandlerKeys(trigger);
  const own = privateHandlerNames(trigger);
  const present = new Set([...shared, ...own]);
  const added = [...wanted].filter((name) => !present.has(name));
  const chosen = added.filter((name) => input.secretKeys.includes(name));
  const set = input.privateSecrets.filter(
    ({ name }) => added.includes(name) && !chosen.includes(name),
  );
  const missing = added.find(
    (name) =>
      !chosen.includes(name) && !set.some((secret) => secret.name === name),
  );
  if (missing !== undefined)
    return err({ type: "SECRET_VALUE_REQUIRED", data: { key: missing } });
  const keepsSecrets =
    added.length === 0 &&
    wanted.size === present.size &&
    config.signingKey === (trigger.webhook?.signingState !== "unsigned");
  return ok({
    ...(keepsSecrets
      ? {}
      : {
          secretKeys: [...shared.filter((key) => wanted.has(key)), ...chosen],
        }),
    privateSecrets: { set, remove: own.filter((name) => !wanted.has(name)) },
  });
}

function approvedSigning(
  trigger: Trigger,
  config: WebhookProposalConfig,
  choice: SigningSecretChoice | undefined,
): Result<SigningSecretChoice | undefined, ProposalError> {
  const hasKey = trigger.webhook?.signingState !== "unsigned";
  if (hasKey === config.signingKey) return ok(undefined);
  if (!config.signingKey) return ok({ type: "none" });
  return choice === undefined || choice.type === "none"
    ? err({ type: "SIGNING_CHOICE_REQUIRED" })
    : ok(choice);
}

function personOf(person: Person): ScopeActor {
  return { kind: "person", id: person.userId, name: person.name };
}
