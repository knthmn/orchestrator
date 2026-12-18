import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  ENV_NAME_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
} from "@/definitions/secret.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import {
  secretAgentTable,
  secretTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookTable } from "@/server/database/webhook.schema";
import { Redactor } from "@/server/secrets/Redactor";

import { managesLocal } from "./scopeAuthority";

type Deps = Pick<Cradle, "database" | "secretCipher" | "scopes">;

type GrantAgent = Pick<
  typeof agentTable.$inferSelect,
  "id" | "name" | "scopeId" | "managesScope"
>;

type SecretRow = typeof secretTable.$inferSelect;

export type SecretGranter =
  | { agentId: string }
  | { userId: string; name: string };

export type SecretError =
  | { type: "GRANT_FORBIDDEN" }
  | { type: "SECRET_NOT_FOUND" }
  | { type: "KEY_TAKEN" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "AGENT_OUTSIDE_SCOPE" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "INVALID_VALUE" };

export type SecretResolveError =
  | { type: "SECRET_NOT_FOUND"; data: { key: string } }
  | { type: "NOT_GRANTED"; data: { key: string } }
  | { type: "NO_VALUE"; data: { key: string } }
  | { type: "INVALID_ENV_NAME"; data: { name: string } };

export type SecretWithAgents = SecretDto & { agentAddresses: string[] };

export class SecretKeyError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "Stored secrets cannot be decrypted with SECRETS_ENCRYPTION_KEY",
      options,
    );
    this.name = "SecretKeyError";
  }
}

export class SecretService {
  readonly redactor = new Redactor();
  readonly #loaded = new Map<string, number>();

  constructor(private readonly deps: Deps) {}

  async list(): Promise<SecretWithAgents[]> {
    const rows = await this.deps.database
      .select()
      .from(secretTable)
      .orderBy(asc(secretTable.key));
    return this.#withAgents(rows);
  }

  async listForAgent(agentId: string): Promise<SecretWithAgents[]> {
    const rows = await this.deps.database
      .select({ secret: secretTable })
      .from(secretTable)
      .innerJoin(
        secretAgentTable,
        and(
          eq(secretAgentTable.secretId, secretTable.id),
          eq(secretAgentTable.agentId, agentId),
        ),
      )
      .innerJoin(
        agentTable,
        and(
          eq(agentTable.id, agentId),
          eq(agentTable.scopeId, secretTable.scopeId),
        ),
      )
      .orderBy(asc(secretTable.key));
    return this.#withAgents(rows.map((row) => row.secret));
  }

  async get(id: string): Promise<Result<SecretWithAgents, SecretError>> {
    const [row] = await this.deps.database
      .select()
      .from(secretTable)
      .where(eq(secretTable.id, id));
    if (row === undefined) return err({ type: "SECRET_NOT_FOUND" });
    const [secret] = await this.#withAgents([row]);
    return secret === undefined
      ? err({ type: "SECRET_NOT_FOUND" })
      : ok(secret);
  }

  async find(
    scopeId: string,
    key: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const [row] = await this.deps.database
      .select({ id: secretTable.id })
      .from(secretTable)
      .where(and(eq(secretTable.scopeId, scopeId), eq(secretTable.key, key)));
    if (row === undefined) return err({ type: "SECRET_NOT_FOUND" });
    return this.get(row.id);
  }

  async create(input: {
    scopeId: string;
    key: string;
    description: string;
    agentIds: string[];
    granter?: SecretGranter;
  }): Promise<Result<SecretWithAgents, SecretError>> {
    const { scopeId } = input;
    if ((await this.deps.scopes.get(scopeId)).isErr()) {
      return err({ type: "SCOPE_NOT_FOUND" });
    }
    const id = randomUUID();
    try {
      const result = await this.deps.database.transaction(async (tx) => {
        const agents = await this.#lockAgents(
          tx,
          input.agentIds,
          input.granter,
        );
        const outside = this.#checkAgents(scopeId, input.agentIds, agents);
        if (outside) return outside;
        await tx.insert(secretTable).values({
          id,
          scopeId,
          key: input.key,
          description: input.description,
        });
        if (input.agentIds.length > 0) {
          await tx
            .insert(secretAgentTable)
            .values(
              input.agentIds.map((agentId) => ({
                secretId: id,
                agentId,
                ...this.#source(input.granter, agents),
              })),
            )
            .onConflictDoNothing();
        }
        return undefined;
      });
      if (result) return err(result);
    } catch (error) {
      if (uniqueViolation(error) === "secret_scope_key_index") {
        return err({ type: "KEY_TAKEN" });
      }
      throw error;
    }
    return this.get(id);
  }

  async update(
    id: string,
    changes: {
      description?: string | undefined;
      grant?: string[] | undefined;
      revoke?: string[] | undefined;
    },
    granter?: SecretGranter,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const { description, grant = [], revoke = [] } = changes;
    const result = await this.deps.database.transaction(async (tx) => {
      const agents = await this.#lockAgents(tx, grant, granter);
      const [locked] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, id))
        .for("update");
      if (!locked) return { type: "SECRET_NOT_FOUND" } as const;
      const outside = this.#checkAgents(locked.scopeId, grant, agents);
      if (outside !== undefined) return outside;
      await tx
        .update(secretTable)
        .set({
          ...(description === undefined ? {} : { description }),
          updatedAt: new Date(),
        })
        .where(eq(secretTable.id, id));
      if (revoke.length > 0) {
        await tx
          .delete(secretAgentTable)
          .where(
            and(
              eq(secretAgentTable.secretId, id),
              inArray(secretAgentTable.agentId, revoke),
            ),
          );
      }
      if (grant.length > 0) {
        await tx
          .insert(secretAgentTable)
          .values(
            [...new Set(grant)].map((agentId) => ({
              secretId: id,
              agentId,
              ...this.#source(granter, agents),
            })),
          )
          .onConflictDoNothing();
      }
      return undefined;
    });
    return result === undefined ? this.get(id) : err(result);
  }

  async declare(input: {
    scopeId: string;
    key: string;
    description: string | undefined;
    agentIds: string[];
    granter?: SecretGranter;
  }): Promise<Result<SecretWithAgents, SecretError>> {
    const { scopeId } = input;
    const existing = await this.find(scopeId, input.key);
    if (existing.isErr()) {
      const created = await this.create({
        scopeId,
        key: input.key,
        description: input.description ?? "",
        agentIds: input.agentIds,
        ...(input.granter === undefined ? {} : { granter: input.granter }),
      });
      if (created.isErr() && created.error.type === "KEY_TAKEN") {
        return this.declare({ ...input, scopeId });
      }
      return created;
    }
    return this.update(
      existing.value.id,
      {
        description: input.description,
        grant: input.agentIds,
      },
      input.granter,
    );
  }

  async grant(
    secretId: string,
    agentId: string,
    granter?: SecretGranter,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(secretId);
    if (existing.isErr()) return existing;
    const result = await this.deps.database.transaction(async (tx) => {
      const agents = await this.#lockAgents(tx, [agentId], granter);
      const [locked] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, secretId))
        .for("update");
      if (locked === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      const outside = this.#checkAgents(locked.scopeId, [agentId], agents);
      if (outside !== undefined) return err(outside);
      if (!this.#mayGrant(locked.scopeId, granter, agents))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      await tx
        .insert(secretAgentTable)
        .values({ secretId, agentId, ...this.#source(granter, agents) })
        .onConflictDoNothing();
      return ok(undefined);
    });
    return result.isErr() ? err(result.error) : this.get(secretId);
  }

  async revoke(
    secretId: string,
    agentId: string,
    granter?: SecretGranter,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(secretId);
    if (existing.isErr()) return existing;
    const result = await this.deps.database.transaction(async (tx) => {
      const agents = await this.#lockAgents(tx, [agentId], granter);
      const [locked] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, secretId))
        .for("update");
      if (locked === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      if (!this.#mayGrant(locked.scopeId, granter, agents))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      await tx
        .delete(secretAgentTable)
        .where(
          and(
            eq(secretAgentTable.secretId, secretId),
            eq(secretAgentTable.agentId, agentId),
          ),
        );
      return ok(undefined);
    });
    return result.isErr() ? err(result.error) : this.get(secretId);
  }

  async #lockAgents(
    tx: Transaction,
    targets: string[],
    granter: SecretGranter | undefined,
  ): Promise<ReadonlyMap<string, GrantAgent>> {
    const ids = new Set(targets);
    if (granter && "agentId" in granter) ids.add(granter.agentId);
    if (ids.size === 0) return new Map();
    const rows = await tx
      .select({
        id: agentTable.id,
        scopeId: agentTable.scopeId,
        managesScope: agentTable.managesScope,
        name: agentTable.name,
      })
      .from(agentTable)
      .where(inArray(agentTable.id, [...ids]))
      .orderBy(asc(agentTable.id))
      .for("share");
    return new Map(rows.map((agent) => [agent.id, agent]));
  }

  #source(
    granter: SecretGranter | undefined,
    agents: ReadonlyMap<string, GrantAgent>,
  ) {
    if (granter === undefined) return {};
    if ("userId" in granter)
      return { grantedByUserId: granter.userId, grantedByName: granter.name };
    const agent = agents.get(granter.agentId);
    return {
      grantedByAgentId: granter.agentId,
      grantedByName: agent?.name ?? null,
    };
  }

  #mayGrant(
    scopeId: string,
    granter: SecretGranter | undefined,
    agents: ReadonlyMap<string, GrantAgent>,
  ): boolean {
    if (granter === undefined || "userId" in granter) return true;
    const agent = agents.get(granter.agentId);
    return agent !== undefined && managesLocal(agent, scopeId);
  }

  async move(
    id: string,
    scopeId: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    if ((await this.deps.scopes.get(scopeId)).isErr()) {
      return err({ type: "SCOPE_NOT_FOUND" });
    }
    if (existing.value.scopeId === scopeId) return ok(existing.value);
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx
          .update(secretTable)
          .set({ scopeId, updatedAt: new Date() })
          .where(eq(secretTable.id, id));
        await tx
          .delete(secretAgentTable)
          .where(eq(secretAgentTable.secretId, id));
        await tx
          .delete(secretTriggerTable)
          .where(eq(secretTriggerTable.secretId, id));
      });
    } catch (error) {
      if (uniqueViolation(error) === "secret_scope_key_index") {
        return err({ type: "KEY_TAKEN" });
      }
      throw error;
    }
    return this.get(id);
  }

  async pruneAgentGrants(
    tx: Transaction,
    agentId: string,
    scopeId: string,
  ): Promise<void> {
    await tx
      .delete(secretAgentTable)
      .where(
        and(
          eq(secretAgentTable.agentId, agentId),
          inArray(
            secretAgentTable.secretId,
            tx
              .select({ id: secretTable.id })
              .from(secretTable)
              .where(ne(secretTable.scopeId, scopeId)),
          ),
        ),
      );
  }

  async setValue(
    id: string,
    value: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    if (
      value.length < SECRET_VALUE_MIN_LENGTH ||
      value.length > SECRET_VALUE_MAX_LENGTH
    ) {
      return err({ type: "INVALID_VALUE" });
    }
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    this.redactor.add(existing.value.key, value);
    await this.deps.database
      .update(secretTable)
      .set({
        value: this.deps.secretCipher.encrypt(value, id),
        valueSetAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(secretTable.id, id));
    return this.get(id);
  }

  async deleteValue(
    id: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    await this.deps.database
      .update(secretTable)
      .set({ value: null, valueSetAt: null, updatedAt: new Date() })
      .where(eq(secretTable.id, id));
    return this.get(id);
  }

  async delete(id: string): Promise<Result<void, SecretError>> {
    const deleted = await this.deps.database
      .delete(secretTable)
      .where(eq(secretTable.id, id))
      .returning({ id: secretTable.id });
    return deleted.length === 0
      ? err({ type: "SECRET_NOT_FOUND" })
      : ok(undefined);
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
        const [agent] = await tx
          .select({ scopeId: agentTable.scopeId })
          .from(agentTable)
          .where(eq(agentTable.id, agentId));
        if (agent === undefined)
          return err({
            type: "SECRET_NOT_FOUND",
            data: { key: keys[0] ?? "" },
          } as const);
        const rows = await tx
          .selectDistinctOn([secretTable.id], {
            id: secretTable.id,
            key: secretTable.key,
            value: secretTable.value,
            grantedTo: secretAgentTable.agentId,
          })
          .from(secretTable)
          .leftJoin(
            secretAgentTable,
            and(
              eq(secretAgentTable.secretId, secretTable.id),
              eq(secretAgentTable.agentId, agentId),
            ),
          )
          .where(
            and(
              inArray(secretTable.key, keys),
              eq(secretTable.scopeId, agent.scopeId),
            ),
          );
        const authorized: { id: string; key: string; ciphertext: string }[] =
          [];
        for (const key of keys) {
          const row = rows.find((candidate) => candidate.key === key);
          if (row === undefined) {
            return err({ type: "SECRET_NOT_FOUND", data: { key } } as const);
          }
          if (row.grantedTo === null) {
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
    const rows = await this.deps.database
      .select({ triggerId: secretTriggerTable.triggerId, key: secretTable.key })
      .from(secretTriggerTable)
      .innerJoin(secretTable, eq(secretTable.id, secretTriggerTable.secretId))
      .where(inArray(secretTriggerTable.triggerId, triggerIds))
      .orderBy(asc(secretTable.key));
    for (const row of rows) {
      grants.set(row.triggerId, [
        ...(grants.get(row.triggerId) ?? []),
        row.key,
      ]);
    }
    return grants;
  }

  async resolveForTrigger(triggerId: string): Promise<{
    secrets: Record<string, string>;
    signingSecret: string | undefined;
  }> {
    return this.deps.database.transaction(
      async (tx) => {
        const [trigger] = await tx
          .select({
            scopeId: triggerTable.scopeId,
            signingKey: webhookTable.signingSecretKey,
          })
          .from(triggerTable)
          .leftJoin(webhookTable, eq(webhookTable.triggerId, triggerTable.id))
          .where(
            and(eq(triggerTable.id, triggerId), isNull(triggerTable.deletedAt)),
          );
        if (!trigger) return { secrets: {}, signingSecret: undefined };
        const rows = await tx
          .select({
            id: secretTable.id,
            key: secretTable.key,
            scopeId: secretTable.scopeId,
            value: secretTable.value,
          })
          .from(secretTriggerTable)
          .innerJoin(
            secretTable,
            eq(secretTable.id, secretTriggerTable.secretId),
          )
          .where(eq(secretTriggerTable.triggerId, triggerId));
        const values = new Map<string, string>();
        for (const row of rows) {
          if (row.value === null || row.scopeId !== trigger.scopeId) continue;
          const value = this.deps.secretCipher.decrypt(row.value, row.id);
          this.redactor.add(row.key, value);
          values.set(row.key, value);
        }
        return {
          secrets: Object.fromEntries(values),
          signingSecret:
            trigger.signingKey === null
              ? undefined
              : values.get(trigger.signingKey),
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async loadRedactions(): Promise<void> {
    const rows = await this.deps.database
      .select({
        id: secretTable.id,
        key: secretTable.key,
        value: secretTable.value,
        valueSetAt: secretTable.valueSetAt,
      })
      .from(secretTable)
      .where(isNotNull(secretTable.value));
    for (const row of rows) {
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

  async #withAgents(rows: SecretRow[]): Promise<SecretWithAgents[]> {
    const ids = rows.map((row) => row.id);
    const grants =
      ids.length === 0
        ? []
        : await this.deps.database
            .select({
              id: secretAgentTable.id,
              grantedByAgentId: secretAgentTable.grantedByAgentId,
              grantedByUserId: secretAgentTable.grantedByUserId,
              grantedByName: secretAgentTable.grantedByName,
              grantedAt: secretAgentTable.grantedAt,
              secretId: secretAgentTable.secretId,
              agentId: agentTable.id,
              address: agentTable.address,
            })
            .from(secretAgentTable)
            .innerJoin(agentTable, eq(agentTable.id, secretAgentTable.agentId))
            .where(inArray(secretAgentTable.secretId, ids))
            .orderBy(asc(agentTable.address));
    const triggerGrants =
      ids.length === 0
        ? []
        : await this.deps.database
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
      const own = grants.filter((grant) => grant.secretId === row.id);
      return {
        id: row.id,
        scopeId: row.scopeId,
        key: row.key,
        description: row.description,
        valueSetAt: row.valueSetAt,
        agentIds: [...new Set(own.map((grant) => grant.agentId))],
        grants: own.map(
          ({ secretId: _secretId, address: _address, ...grant }) => grant,
        ),
        agentAddresses: [...new Set(own.map((grant) => grant.address))],
        triggerNames: triggerGrants
          .filter((grant) => grant.secretId === row.id)
          .map((grant) => grant.name),
        createdAt: row.createdAt,
      };
    });
  }

  #checkAgents(
    scopeId: string,
    agentIds: string[],
    agents: ReadonlyMap<string, GrantAgent>,
  ): SecretError | undefined {
    for (const id of new Set(agentIds)) {
      const agent = agents.get(id);
      if (!agent) return { type: "AGENT_NOT_FOUND" };
      if (agent.scopeId !== scopeId) return { type: "AGENT_OUTSIDE_SCOPE" };
    }
    return undefined;
  }
}

export function toSecretDto(secret: SecretWithAgents): SecretDto {
  return {
    id: secret.id,
    scopeId: secret.scopeId,
    key: secret.key,
    description: secret.description,
    valueSetAt: secret.valueSetAt,
    agentIds: secret.agentIds,
    grants: secret.grants,
    triggerNames: secret.triggerNames,
    createdAt: secret.createdAt,
  };
}

function uniqueViolation(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const { code, constraint } = cause as { code?: string; constraint?: string };
  return code === "23505" ? constraint : undefined;
}
