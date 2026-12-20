import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  GrantHistoryDto,
  GrantRecipient,
  GrantRecipientRef,
} from "@/definitions/grant.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import {
  ENV_NAME_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
} from "@/definitions/secret.defn";
import {
  type PrivateSecretDto,
  type PrivateSecretPurpose,
  TRIGGER_SECRETS_MAX,
} from "@/definitions/trigger.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import { scopeTable } from "@/server/database/scope.schema";
import {
  secretGrantTable,
  secretTable,
  secretTriggerTable,
  triggerSecretTable,
} from "@/server/database/secret.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookTable } from "@/server/database/webhook.schema";
import { Redactor } from "@/server/secrets/Redactor";

import {
  grantHistory,
  lockGrantRecipient,
  logGrant,
  mayGrant,
  recipientRef,
  removeSecretGrants,
} from "./grants";

type Deps = Pick<Cradle, "database" | "secretCipher">;

type SecretRow = typeof secretTable.$inferSelect;

export type SecretPrincipal =
  | { kind: "agent"; id: string }
  | { kind: "scope"; id: string }
  | { kind: "trigger"; id: string };

export type HandlerSecretsProblem =
  | { type: "SECRET_NAME_CONFLICT"; data: { key: string; trigger: string } }
  | { type: "SIGNING_KEY_AS_SECRET"; data: { key: string; trigger: string } }
  | { type: "TOO_MANY_SECRETS"; data: { trigger: string } };

export type SecretError =
  | { type: "GRANT_FORBIDDEN" }
  | { type: "SECRET_NOT_FOUND" }
  | { type: "GRANT_NOT_FOUND" }
  | { type: "KEY_TAKEN" }
  | { type: "NOT_DECLARER" }
  | { type: "RECIPIENT_NOT_FOUND" }
  | { type: "INVALID_VALUE" }
  | HandlerSecretsProblem;

export type SecretResolveError =
  | { type: "SECRET_NOT_FOUND"; data: { key: string } }
  | { type: "NOT_GRANTED"; data: { key: string } }
  | { type: "NO_VALUE"; data: { key: string } }
  | { type: "INVALID_ENV_NAME"; data: { name: string } };

export type UsableSecret = SecretDto & {
  via: ("agent" | "scope" | "trigger")[];
};

export class SecretKeyError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "Stored secrets cannot be decrypted with SECRETS_ENCRYPTION_KEY",
      options,
    );
    this.name = "SecretKeyError";
  }
}

export class HandlerSecretsError extends Error {
  constructor(readonly problem: HandlerSecretsProblem) {
    super("The secrets of the trigger conflict");
    this.name = "HandlerSecretsError";
  }
}

export class SecretService {
  readonly redactor = new Redactor();
  readonly #loaded = new Map<string, number>();

  constructor(private readonly deps: Deps) {}

  async list(): Promise<SecretDto[]> {
    const rows = await this.deps.database
      .select()
      .from(secretTable)
      .orderBy(asc(secretTable.key));
    return this.#withDetails(rows);
  }

  async usable(principal: SecretPrincipal): Promise<UsableSecret[]> {
    const scopeId = await this.#principalScope(this.deps.database, principal);
    if (scopeId === null) return [];
    const grants = await this.deps.database
      .select({
        secretId: secretGrantTable.secretId,
        agentId: secretGrantTable.agentId,
        triggerId: secretGrantTable.triggerId,
      })
      .from(secretGrantTable)
      .where(grantMatch(principal, scopeId));
    const ids = [...new Set(grants.map((grant) => grant.secretId))];
    if (ids.length === 0) return [];
    const rows = await this.deps.database
      .select()
      .from(secretTable)
      .where(inArray(secretTable.id, ids))
      .orderBy(asc(secretTable.key));
    const details = await this.#withDetails(rows);
    return details.map((secret) => ({
      ...secret,
      via: [
        ...new Set(
          grants
            .filter((grant) => grant.secretId === secret.id)
            .map((grant) =>
              grant.agentId !== null
                ? ("agent" as const)
                : grant.triggerId !== null
                  ? ("trigger" as const)
                  : ("scope" as const),
            ),
        ),
      ],
    }));
  }

  async authorize(
    principal: SecretPrincipal,
    secretId: string,
  ): Promise<Result<void, { type: "NOT_GRANTED" }>> {
    const allowed = await this.#granted(
      this.deps.database,
      principal,
      secretId,
    );
    return allowed ? ok(undefined) : err({ type: "NOT_GRANTED" });
  }

  async agentKeys(agentIds: string[]): Promise<Map<string, Set<string>>> {
    const keys = new Map<string, Set<string>>(
      agentIds.map((id) => [id, new Set<string>()]),
    );
    if (agentIds.length === 0) return keys;
    const rows = await this.deps.database
      .select({ agentId: agentTable.id, key: secretTable.key })
      .from(agentTable)
      .innerJoin(
        secretGrantTable,
        or(
          eq(secretGrantTable.agentId, agentTable.id),
          eq(secretGrantTable.scopeId, agentTable.scopeId),
        ),
      )
      .innerJoin(secretTable, eq(secretTable.id, secretGrantTable.secretId))
      .where(
        and(inArray(agentTable.id, agentIds), isNull(agentTable.archivedAt)),
      );
    for (const row of rows) keys.get(row.agentId)?.add(row.key);
    return keys;
  }

  async get(id: string): Promise<Result<SecretDto, SecretError>> {
    const [row] = await this.deps.database
      .select()
      .from(secretTable)
      .where(eq(secretTable.id, id));
    if (row === undefined) return err({ type: "SECRET_NOT_FOUND" });
    const [secret] = await this.#withDetails([row]);
    return secret === undefined
      ? err({ type: "SECRET_NOT_FOUND" })
      : ok(secret);
  }

  async find(key: string): Promise<Result<SecretDto, SecretError>> {
    const [row] = await this.deps.database
      .select({ id: secretTable.id })
      .from(secretTable)
      .where(eq(secretTable.key, key));
    if (row === undefined) return err({ type: "SECRET_NOT_FOUND" });
    return this.get(row.id);
  }

  async create(input: {
    key: string;
    description: string;
  }): Promise<Result<SecretDto, SecretError>> {
    const id = randomUUID();
    try {
      await this.deps.database.insert(secretTable).values({
        id,
        key: input.key,
        description: input.description,
      });
    } catch (error) {
      if (uniqueViolation(error) === "secret_key_index") {
        return err({ type: "KEY_TAKEN" });
      }
      throw error;
    }
    return this.get(id);
  }

  async declare(input: {
    agent: ScopeActor & { kind: "agent" };
    key: string;
    description: string | undefined;
  }): Promise<Result<SecretDto, SecretError>> {
    const id = randomUUID();
    try {
      const result = await this.deps.database.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(secretTable)
          .where(eq(secretTable.key, input.key))
          .for("update");
        if (existing !== undefined) {
          if (!(await declarerControls(tx, existing, input.agent.id)))
            return err({ type: "KEY_TAKEN" } as const);
          if (input.description !== undefined) {
            await tx
              .update(secretTable)
              .set({ description: input.description, updatedAt: new Date() })
              .where(eq(secretTable.id, existing.id));
          }
          return ok(existing.id);
        }
        await tx.insert(secretTable).values({
          id,
          key: input.key,
          description: input.description ?? "",
          declaredByAgentId: input.agent.id,
        });
        await tx.insert(secretGrantTable).values({
          secretId: id,
          agentId: input.agent.id,
          grantedBy: input.agent,
        });
        await logGrant(tx, {
          resourceKind: "secret",
          resourceId: id,
          resourceName: input.key,
          recipient: {
            kind: "agent",
            id: input.agent.id,
            name: input.agent.name,
          },
          change: "granted",
          actor: input.agent,
        });
        return ok(id);
      });
      if (result.isErr()) return err(result.error);
      return await this.get(result.value);
    } catch (error) {
      if (uniqueViolation(error) === "secret_key_index") {
        return this.declare(input);
      }
      throw error;
    }
  }

  async update(
    id: string,
    description: string,
    actor: ScopeActor,
  ): Promise<Result<SecretDto, SecretError>> {
    const updated = await this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const rows = await tx
        .update(secretTable)
        .set({ description, updatedAt: new Date() })
        .where(eq(secretTable.id, id))
        .returning({ id: secretTable.id });
      return rows.length === 0
        ? err({ type: "SECRET_NOT_FOUND" } as const)
        : ok(undefined);
    });
    return updated.isErr() ? err(updated.error) : this.get(id);
  }

  async grant(
    secretId: string,
    recipients: GrantRecipient[],
    actor: ScopeActor,
  ): Promise<Result<SecretDto, SecretError>> {
    const granting = this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const triggerIds = recipients
        .filter((recipient) => recipient.kind === "trigger")
        .map((recipient) => recipient.id);
      await lockTriggers(tx, triggerIds);
      const [secret] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, secretId))
        .for("update");
      if (secret === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      const refs: GrantRecipientRef[] = [];
      for (const recipient of unique(recipients)) {
        if (recipient.kind === "trigger" && actor.kind !== "person")
          return err({ type: "GRANT_FORBIDDEN" } as const);
        const ref =
          recipient.kind === "trigger" &&
          !(await isPersonTrigger(tx, recipient.id))
            ? undefined
            : await recipientRef(tx, recipient);
        if (ref === undefined)
          return err({ type: "RECIPIENT_NOT_FOUND" } as const);
        refs.push(ref);
      }
      for (const ref of refs) {
        const inserted = await tx
          .insert(secretGrantTable)
          .values({
            secretId,
            ...recipientColumn(ref),
            grantedBy: actor,
          })
          .onConflictDoNothing()
          .returning({ id: secretGrantTable.id });
        if (inserted.length === 0) continue;
        if (ref.kind === "trigger") {
          await this.checkHandlerSecrets(tx, ref);
          await this.checkSigningKey(tx, ref);
        }
        await logGrant(tx, {
          resourceKind: "secret",
          resourceId: secretId,
          resourceName: secret.key,
          recipient: ref,
          change: "granted",
          actor,
        });
      }
      return ok(undefined);
    });
    try {
      const result = await granting;
      return result.isErr() ? err(result.error) : await this.get(secretId);
    } catch (error) {
      if (error instanceof HandlerSecretsError) return err(error.problem);
      throw error;
    }
  }

  async checkHandlerSecrets(
    tx: Transaction,
    trigger: { id: string; name: string },
  ): Promise<void> {
    const granted = await tx
      .select({ key: secretTable.key })
      .from(secretGrantTable)
      .innerJoin(secretTable, eq(secretTable.id, secretGrantTable.secretId))
      .where(eq(secretGrantTable.triggerId, trigger.id));
    const own = await tx
      .select({ name: triggerSecretTable.name })
      .from(triggerSecretTable)
      .where(
        and(
          eq(triggerSecretTable.triggerId, trigger.id),
          eq(triggerSecretTable.purpose, "handler"),
        ),
      );
    const keys = new Set(granted.map((row) => row.key));
    const conflict = own.find((row) => keys.has(row.name));
    if (conflict !== undefined) {
      throw new HandlerSecretsError({
        type: "SECRET_NAME_CONFLICT",
        data: { key: conflict.name, trigger: trigger.name },
      });
    }
    if (granted.length + own.length > TRIGGER_SECRETS_MAX) {
      throw new HandlerSecretsError({
        type: "TOO_MANY_SECRETS",
        data: { trigger: trigger.name },
      });
    }
  }

  async checkSigningKey(
    tx: Transaction,
    trigger: { id: string; name: string },
  ): Promise<void> {
    const [shared] = await tx
      .select({ key: secretTable.key })
      .from(secretGrantTable)
      .innerJoin(secretTable, eq(secretTable.id, secretGrantTable.secretId))
      .innerJoin(
        secretTriggerTable,
        and(
          eq(secretTriggerTable.secretId, secretGrantTable.secretId),
          eq(secretTriggerTable.triggerId, secretGrantTable.triggerId),
        ),
      )
      .innerJoin(
        webhookTable,
        and(
          eq(webhookTable.triggerId, secretGrantTable.triggerId),
          eq(webhookTable.signingSecretKey, secretTable.key),
        ),
      )
      .where(eq(secretGrantTable.triggerId, trigger.id));
    if (shared !== undefined)
      throw new HandlerSecretsError({
        type: "SIGNING_KEY_AS_SECRET",
        data: { key: shared.key, trigger: trigger.name },
      });
  }

  async writePrivateSecrets(
    tx: Transaction,
    input: {
      triggerId: string;
      purpose: PrivateSecretPurpose;
      set: { name: string; value: string }[];
      remove: string[];
      setBy: ScopeActor;
    },
  ): Promise<void> {
    const matching = (names: string[]) =>
      and(
        eq(triggerSecretTable.triggerId, input.triggerId),
        eq(triggerSecretTable.purpose, input.purpose),
        inArray(triggerSecretTable.name, names),
      );
    const replaced = [...input.remove, ...input.set.map(({ name }) => name)];
    await tx.delete(triggerSecretTable).where(matching(replaced));
    for (const { name, value } of input.set) {
      const id = randomUUID();
      this.redactor.add(name, value);
      await tx.insert(triggerSecretTable).values({
        id,
        triggerId: input.triggerId,
        purpose: input.purpose,
        name,
        value: this.deps.secretCipher.encrypt(value, id),
        setBy: input.setBy,
        setAt: new Date(),
      });
    }
  }

  async privateSecrets(
    triggerIds: string[],
  ): Promise<Map<string, PrivateSecretDto[]>> {
    const secrets = new Map<string, PrivateSecretDto[]>();
    if (triggerIds.length === 0) return secrets;
    const rows = await this.deps.database
      .select({
        triggerId: triggerSecretTable.triggerId,
        purpose: triggerSecretTable.purpose,
        name: triggerSecretTable.name,
        setAt: triggerSecretTable.setAt,
      })
      .from(triggerSecretTable)
      .where(inArray(triggerSecretTable.triggerId, triggerIds))
      .orderBy(asc(triggerSecretTable.purpose), asc(triggerSecretTable.name));
    for (const { triggerId, ...secret } of rows) {
      secrets.set(triggerId, [...(secrets.get(triggerId) ?? []), secret]);
    }
    return secrets;
  }

  async revoke(
    secretId: string,
    target: { grantId: string } | GrantRecipient,
    actor: ScopeActor,
  ): Promise<Result<SecretDto, SecretError>> {
    const result = await this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const match =
        "grantId" in target
          ? eq(secretGrantTable.id, target.grantId)
          : target.kind === "agent"
            ? eq(secretGrantTable.agentId, target.id)
            : target.kind === "trigger"
              ? eq(secretGrantTable.triggerId, target.id)
              : eq(secretGrantTable.scopeId, target.id);
      const where = and(eq(secretGrantTable.secretId, secretId), match);
      const granted = await tx
        .select({ triggerId: secretGrantTable.triggerId })
        .from(secretGrantTable)
        .where(where);
      await lockTriggers(
        tx,
        "kind" in target && target.kind === "trigger"
          ? [target.id]
          : granted.flatMap((grant) => grant.triggerId ?? []),
      );
      const [secret] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, secretId))
        .for("update");
      if (secret === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      const [peek] = await tx
        .select({
          agentId: secretGrantTable.agentId,
          scopeId: secretGrantTable.scopeId,
          triggerId: secretGrantTable.triggerId,
        })
        .from(secretGrantTable)
        .where(where);
      const ref = await lockGrantRecipient(tx, peek);
      const [removed] = await tx
        .delete(secretGrantTable)
        .where(where)
        .returning();
      if (removed === undefined)
        return err({ type: "GRANT_NOT_FOUND" } as const);
      if (ref !== undefined) {
        await logGrant(tx, {
          resourceKind: "secret",
          resourceId: secretId,
          resourceName: secret.key,
          recipient: ref,
          change: "revoked",
          actor,
        });
      }
      return ok(undefined);
    });
    return result.isErr() ? err(result.error) : this.get(secretId);
  }

  async history(secretId: string, page = 0): Promise<GrantHistoryDto> {
    return grantHistory(this.deps.database, "secret", secretId, page);
  }

  async setValue(
    id: string,
    value: string,
    actor: ScopeActor,
    administer = actor.kind === "person",
  ): Promise<Result<SecretDto, SecretError>> {
    if (!isValidValue(value)) return err({ type: "INVALID_VALUE" });
    const set = await this.deps.database.transaction(async (tx) => {
      const [secret] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, id))
        .for("update");
      if (secret === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      if (
        !(administer && (await mayGrant(tx, actor))) &&
        !(
          actor.kind === "agent" &&
          (await declarerControls(tx, secret, actor.id))
        )
      ) {
        return err({ type: "NOT_DECLARER" } as const);
      }
      this.redactor.add(secret.key, value);
      await tx
        .update(secretTable)
        .set({
          value: this.deps.secretCipher.encrypt(value, id),
          valueSetAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(secretTable.id, id));
      return ok(undefined);
    });
    return set.isErr() ? err(set.error) : this.get(id);
  }

  async writeSigningSecret(
    tx: Transaction,
    plan: {
      id: string;
      key: string;
      value?: string | undefined;
      create?: {
        description: string;
        declarer?: ScopeActor & { kind: "agent" };
      };
    },
  ): Promise<void> {
    if (plan.create !== undefined) {
      const declarer = plan.create.declarer;
      await tx.insert(secretTable).values({
        id: plan.id,
        key: plan.key,
        description: plan.create.description,
        declaredByAgentId: declarer?.id ?? null,
      });
      if (declarer !== undefined) {
        await tx.insert(secretGrantTable).values({
          secretId: plan.id,
          agentId: declarer.id,
          grantedBy: declarer,
        });
        await logGrant(tx, {
          resourceKind: "secret",
          resourceId: plan.id,
          resourceName: plan.key,
          recipient: { kind: "agent", id: declarer.id, name: declarer.name },
          change: "granted",
          actor: declarer,
        });
      }
    }
    if (plan.value === undefined) return;
    this.redactor.add(plan.key, plan.value);
    await tx
      .update(secretTable)
      .set({
        value: this.deps.secretCipher.encrypt(plan.value, plan.id),
        valueSetAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(secretTable.id, plan.id));
  }

  async setDeclaredValue(
    input: {
      agent: ScopeActor & { kind: "agent" };
      key: string;
      value: string;
      description: string | undefined;
    },
    administer = false,
  ): Promise<Result<SecretDto, SecretError>> {
    const declared = await this.declare(input);
    if (declared.isOk()) {
      return this.setValue(declared.value.id, input.value, input.agent);
    }
    if (declared.error.type !== "KEY_TAKEN") return declared;
    if (!administer) return err({ type: "NOT_DECLARER" });
    const existing = await this.find(input.key);
    if (existing.isErr()) return existing;
    return this.setValue(existing.value.id, input.value, input.agent, true);
  }

  async releaseDeclared(
    tx: Transaction,
    secretId: string,
    actor: ScopeActor,
  ): Promise<void> {
    const [declared] = await tx
      .select({
        key: secretTable.key,
        id: agentTable.id,
        name: agentTable.name,
      })
      .from(secretTable)
      .innerJoin(agentTable, eq(agentTable.id, secretTable.declaredByAgentId))
      .where(eq(secretTable.id, secretId));
    if (declared === undefined) return;
    const { key, ...agent } = declared;
    await tx
      .update(secretTable)
      .set({ declaredByAgentId: null, updatedAt: new Date() })
      .where(eq(secretTable.id, secretId));
    const revoked = await tx
      .delete(secretGrantTable)
      .where(
        and(
          eq(secretGrantTable.secretId, secretId),
          eq(secretGrantTable.agentId, agent.id),
        ),
      )
      .returning({ secretId: secretGrantTable.secretId });
    if (revoked.length === 0) return;
    await logGrant(tx, {
      resourceKind: "secret",
      resourceId: secretId,
      resourceName: key,
      recipient: { kind: "agent", ...agent },
      change: "revoked",
      actor,
    });
  }

  async deleteValue(
    id: string,
    actor: ScopeActor,
  ): Promise<Result<SecretDto, SecretError>> {
    const deleted = await this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const rows = await tx
        .update(secretTable)
        .set({ value: null, valueSetAt: null, updatedAt: new Date() })
        .where(eq(secretTable.id, id))
        .returning({ id: secretTable.id });
      return rows.length === 0
        ? err({ type: "SECRET_NOT_FOUND" } as const)
        : ok(undefined);
    });
    return deleted.isErr() ? err(deleted.error) : this.get(id);
  }

  async delete(
    id: string,
    actor: ScopeActor,
  ): Promise<Result<void, SecretError>> {
    return this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const [secret] = await tx
        .select({ id: secretTable.id, key: secretTable.key })
        .from(secretTable)
        .where(eq(secretTable.id, id))
        .for("update");
      if (secret === undefined) return err({ type: "SECRET_NOT_FOUND" });
      await removeSecretGrants(tx, secret, actor);
      await tx.delete(secretTable).where(eq(secretTable.id, id));
      return ok(undefined);
    });
  }

  async resolve(
    agentId: string,
    bindings: Record<string, string>,
  ): Promise<Result<Record<string, string>, SecretResolveError>> {
    const invalid = Object.keys(bindings).find(
      (name) => !ENV_NAME_PATTERN.test(name),
    );
    if (invalid !== undefined) {
      return err({ type: "INVALID_ENV_NAME", data: { name: invalid } });
    }
    const keys = [...new Set(Object.values(bindings))];
    if (keys.length === 0) return ok({});
    return this.deps.database.transaction(
      async (tx) => {
        const principal = { kind: "agent", id: agentId } as const;
        const scopeId = await this.#principalScope(tx, principal);
        const rows = await tx
          .select({
            id: secretTable.id,
            key: secretTable.key,
            value: secretTable.value,
          })
          .from(secretTable)
          .where(inArray(secretTable.key, keys));
        const authorized: { id: string; key: string; ciphertext: string }[] =
          [];
        for (const key of keys) {
          const row = rows.find((candidate) => candidate.key === key);
          if (row === undefined) {
            return err({ type: "SECRET_NOT_FOUND", data: { key } } as const);
          }
          if (
            scopeId === null ||
            !(await this.#granted(tx, principal, row.id, scopeId))
          ) {
            return err({ type: "NOT_GRANTED", data: { key } } as const);
          }
          if (row.value === null)
            return err({ type: "NO_VALUE", data: { key } } as const);
          authorized.push({ id: row.id, key, ciphertext: row.value });
        }
        const values = new Map<string, string>();
        for (const { id, key, ciphertext } of authorized) {
          const value = this.deps.secretCipher.decrypt(ciphertext, id);
          this.redactor.add(key, value);
          values.set(key, value);
        }
        return ok(
          Object.fromEntries(
            Object.entries(bindings).map(([name, key]) => [
              name,
              values.get(key) ?? "",
            ]),
          ),
        );
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async triggerGrants(triggerIds: string[]): Promise<Map<string, string[]>> {
    const grants = new Map<string, string[]>();
    if (triggerIds.length === 0) return grants;
    const [bound, granted] = await Promise.all([
      this.deps.database
        .select({
          triggerId: secretTriggerTable.triggerId,
          key: secretTable.key,
        })
        .from(secretTriggerTable)
        .innerJoin(secretTable, eq(secretTable.id, secretTriggerTable.secretId))
        .where(inArray(secretTriggerTable.triggerId, triggerIds)),
      this.deps.database
        .select({ triggerId: secretGrantTable.triggerId, key: secretTable.key })
        .from(secretGrantTable)
        .innerJoin(secretTable, eq(secretTable.id, secretGrantTable.secretId))
        .where(inArray(secretGrantTable.triggerId, triggerIds)),
    ]);
    for (const row of [...bound, ...granted]) {
      if (row.triggerId === null) continue;
      const keys = grants.get(row.triggerId) ?? [];
      if (!keys.includes(row.key)) keys.push(row.key);
      grants.set(row.triggerId, keys);
    }
    for (const keys of grants.values()) keys.sort();
    return grants;
  }

  async resolveForTrigger(triggerId: string): Promise<
    | {
        secrets: Record<string, string>;
        signingSecret: string | undefined;
        signingMissing: boolean;
        leftOut: string[];
      }
    | undefined
  > {
    return this.deps.database.transaction(
      async (tx) => {
        const [trigger] = await tx
          .select({
            ownerAgentId: triggerTable.ownerAgentId,
            signingKey: webhookTable.signingSecretKey,
            signingPrivate: webhookTable.signingPrivate,
          })
          .from(triggerTable)
          .leftJoin(webhookTable, eq(webhookTable.triggerId, triggerTable.id))
          .where(
            and(eq(triggerTable.id, triggerId), isNull(triggerTable.deletedAt)),
          );
        if (!trigger) return undefined;
        const columns = {
          id: secretTable.id,
          key: secretTable.key,
          value: secretTable.value,
        };
        const bound = await tx
          .select(columns)
          .from(secretTriggerTable)
          .innerJoin(
            secretTable,
            eq(secretTable.id, secretTriggerTable.secretId),
          )
          .where(eq(secretTriggerTable.triggerId, triggerId));
        const principal: SecretPrincipal =
          trigger.ownerAgentId === null
            ? { kind: "trigger", id: triggerId }
            : { kind: "agent", id: trigger.ownerAgentId };
        const granted =
          principal.kind === "trigger"
            ? await tx
                .select(columns)
                .from(secretGrantTable)
                .innerJoin(
                  secretTable,
                  eq(secretTable.id, secretGrantTable.secretId),
                )
                .where(eq(secretGrantTable.triggerId, triggerId))
            : [];
        const values = new Map<string, string>();
        const leftOut: string[] = [];
        let signingSecret: string | undefined;
        for (const row of [...bound, ...granted]) {
          if (values.has(row.key) || leftOut.includes(row.key)) continue;
          const signing = row.key === trigger.signingKey && bound.includes(row);
          const allowed =
            granted.some((grant) => grant.id === row.id) ||
            (principal.kind === "agent" &&
              (await this.#granted(tx, principal, row.id)));
          if (!signing && !allowed) {
            leftOut.push(row.key);
            continue;
          }
          if (row.value === null) continue;
          const value = this.deps.secretCipher.decrypt(row.value, row.id);
          this.redactor.add(row.key, value);
          if (signing) signingSecret = value;
          if (allowed) values.set(row.key, value);
        }
        const own =
          principal.kind === "trigger"
            ? await tx
                .select()
                .from(triggerSecretTable)
                .where(eq(triggerSecretTable.triggerId, triggerId))
            : [];
        for (const row of own) {
          const value = this.deps.secretCipher.decrypt(row.value, row.id);
          this.redactor.add(row.name, value);
          if (row.purpose === "signing") signingSecret = value;
          else values.set(row.name, value);
        }
        return {
          secrets: Object.fromEntries(values),
          signingSecret,
          signingMissing:
            principal.kind === "trigger" &&
            signingSecret === undefined &&
            (trigger.signingPrivate === true || trigger.signingKey !== null),
          leftOut: [...new Set(leftOut)].sort(),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async loadRedactions(): Promise<void> {
    const shared = await this.deps.database
      .select({
        id: secretTable.id,
        key: secretTable.key,
        value: secretTable.value,
        valueSetAt: secretTable.valueSetAt,
      })
      .from(secretTable)
      .where(isNotNull(secretTable.value));
    const own = await this.deps.database
      .select({
        id: triggerSecretTable.id,
        key: triggerSecretTable.name,
        value: triggerSecretTable.value,
        valueSetAt: triggerSecretTable.setAt,
      })
      .from(triggerSecretTable);
    for (const row of [...shared, ...own]) {
      const setAt = row.valueSetAt?.getTime() ?? 0;
      if (row.value === null || this.#loaded.get(row.id) === setAt) continue;
      let value: string;
      try {
        value = this.deps.secretCipher.decrypt(row.value, row.id);
      } catch (error) {
        throw new SecretKeyError({ cause: error });
      }
      this.redactor.add(row.key, value);
      this.#loaded.set(row.id, setAt);
    }
  }

  async #principalScope(
    tx: Pick<Transaction, "select">,
    principal: SecretPrincipal,
  ): Promise<string | null> {
    if (principal.kind === "scope") return principal.id;
    if (principal.kind === "trigger") return "";
    const [agent] = await tx
      .select({
        scopeId: agentTable.scopeId,
        archivedAt: agentTable.archivedAt,
      })
      .from(agentTable)
      .where(eq(agentTable.id, principal.id));
    return agent === undefined || agent.archivedAt !== null
      ? null
      : agent.scopeId;
  }

  async #granted(
    tx: Pick<Transaction, "select">,
    principal: SecretPrincipal,
    secretId: string,
    knownScopeId?: string,
  ): Promise<boolean> {
    const scopeId = knownScopeId ?? (await this.#principalScope(tx, principal));
    if (scopeId === null) return false;
    const [row] = await tx
      .select({ id: secretGrantTable.id })
      .from(secretGrantTable)
      .where(
        and(
          eq(secretGrantTable.secretId, secretId),
          grantMatch(principal, scopeId),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async #withDetails(rows: SecretRow[]): Promise<SecretDto[]> {
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return [];
    const grants = await this.deps.database
      .select({
        grant: secretGrantTable,
        agentName: agentTable.name,
        scopeName: scopeTable.name,
        triggerName: triggerTable.name,
        triggerKind: triggerTable.kind,
      })
      .from(secretGrantTable)
      .leftJoin(agentTable, eq(agentTable.id, secretGrantTable.agentId))
      .leftJoin(scopeTable, eq(scopeTable.id, secretGrantTable.scopeId))
      .leftJoin(triggerTable, eq(triggerTable.id, secretGrantTable.triggerId))
      .where(inArray(secretGrantTable.secretId, ids))
      .orderBy(asc(secretGrantTable.grantedAt), asc(secretGrantTable.id));
    const scopeIds = [
      ...new Set(
        grants.flatMap(({ grant }) =>
          grant.scopeId === null ? [] : [grant.scopeId],
        ),
      ),
    ];
    const members =
      scopeIds.length === 0
        ? []
        : await this.deps.database
            .select({ scopeId: agentTable.scopeId, total: count() })
            .from(agentTable)
            .where(
              and(
                inArray(agentTable.scopeId, scopeIds),
                isNull(agentTable.archivedAt),
              ),
            )
            .groupBy(agentTable.scopeId);
    const declarerIds = [
      ...new Set(
        rows.flatMap((row) =>
          row.declaredByAgentId === null ? [] : [row.declaredByAgentId],
        ),
      ),
    ];
    const declarers =
      declarerIds.length === 0
        ? []
        : await this.deps.database
            .select({ id: agentTable.id, name: agentTable.name })
            .from(agentTable)
            .where(inArray(agentTable.id, declarerIds));
    const triggerGrants = await this.deps.database
      .select({
        secretId: secretTriggerTable.secretId,
        name: triggerTable.name,
      })
      .from(secretTriggerTable)
      .innerJoin(
        triggerTable,
        eq(triggerTable.id, secretTriggerTable.triggerId),
      )
      .where(
        and(
          inArray(secretTriggerTable.secretId, ids),
          isNull(triggerTable.deletedAt),
        ),
      )
      .orderBy(asc(triggerTable.name));
    return rows.map((row) => {
      const declarer = declarers.find(
        (agent) => agent.id === row.declaredByAgentId,
      );
      return {
        id: row.id,
        key: row.key,
        description: row.description,
        declaredBy:
          declarer === undefined ? null : { kind: "agent", ...declarer },
        valueSetAt: row.valueSetAt,
        grants: grants
          .filter(({ grant }) => grant.secretId === row.id)
          .map(({ grant, agentName, scopeName, triggerName, triggerKind }) => ({
            id: grant.id,
            recipient: {
              ...grantRecipient(grant),
              name: agentName ?? scopeName ?? triggerName ?? "",
            },
            isWebhook: triggerKind === "webhook",
            agentCount:
              grant.scopeId === null
                ? null
                : (members.find((member) => member.scopeId === grant.scopeId)
                    ?.total ?? 0),
            grantedBy: grant.grantedBy,
            grantedAt: grant.grantedAt,
          })),
        triggerNames: triggerGrants
          .filter((grant) => grant.secretId === row.id)
          .map((grant) => grant.name),
        createdAt: row.createdAt,
      };
    });
  }
}

function grantMatch(principal: SecretPrincipal, scopeId: string): SQL {
  if (principal.kind === "trigger")
    return eq(secretGrantTable.triggerId, principal.id);
  const scopeGrant = eq(secretGrantTable.scopeId, scopeId);
  return principal.kind === "agent"
    ? (or(eq(secretGrantTable.agentId, principal.id), scopeGrant) as SQL)
    : scopeGrant;
}

function grantRecipient(grant: {
  agentId: string | null;
  scopeId: string | null;
  triggerId: string | null;
}): GrantRecipient {
  if (grant.agentId !== null) return { kind: "agent", id: grant.agentId };
  if (grant.triggerId !== null) return { kind: "trigger", id: grant.triggerId };
  return { kind: "scope", id: grant.scopeId ?? "" };
}

function recipientColumn(ref: GrantRecipientRef) {
  switch (ref.kind) {
    case "agent":
      return { agentId: ref.id };
    case "scope":
      return { scopeId: ref.id };
    case "trigger":
      return { triggerId: ref.id };
  }
}

async function lockTriggers(tx: Transaction, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .select({ id: triggerTable.id })
    .from(triggerTable)
    .where(inArray(triggerTable.id, ids))
    .orderBy(asc(triggerTable.id))
    .for("update");
}

async function isPersonTrigger(
  tx: Pick<Transaction, "select">,
  triggerId: string,
): Promise<boolean> {
  const [trigger] = await tx
    .select({ id: triggerTable.id })
    .from(triggerTable)
    .where(
      and(
        eq(triggerTable.id, triggerId),
        isNull(triggerTable.ownerAgentId),
        isNull(triggerTable.integrationId),
        isNull(triggerTable.deletedAt),
        isNotNull(triggerTable.handler),
      ),
    );
  return trigger !== undefined;
}

function unique(recipients: GrantRecipient[]): GrantRecipient[] {
  const seen = new Set<string>();
  return recipients.filter((recipient) => {
    const key = `${recipient.kind}:${recipient.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueViolation(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const { code, constraint } = cause as { code?: string; constraint?: string };
  return code === "23505" ? constraint : undefined;
}

export async function declarerControls(
  tx: Pick<Transaction, "select">,
  secret: { id: string; declaredByAgentId: string | null },
  agentId: string,
): Promise<boolean> {
  if (secret.declaredByAgentId !== agentId) return false;
  const grants = await tx
    .select({
      agentId: secretGrantTable.agentId,
      scopeId: secretGrantTable.scopeId,
    })
    .from(secretGrantTable)
    .where(eq(secretGrantTable.secretId, secret.id));
  return (
    grants.length === 1 &&
    grants[0]?.agentId === agentId &&
    grants[0].scopeId === null
  );
}

function isValidValue(value: string): boolean {
  return (
    value.length >= SECRET_VALUE_MIN_LENGTH &&
    value.length <= SECRET_VALUE_MAX_LENGTH
  );
}
