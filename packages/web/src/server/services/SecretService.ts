import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  ENV_NAME_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
} from "@/definitions/secret.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  secretAgentTable,
  secretTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { Redactor } from "@/server/secrets/Redactor";

type Deps = Pick<Cradle, "database" | "secretCipher">;

type SecretRow = typeof secretTable.$inferSelect;

export type SecretError =
  | { type: "SECRET_NOT_FOUND" }
  | { type: "KEY_TAKEN" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "INVALID_VALUE" };

export type SecretResolveError =
  | { type: "SECRET_NOT_FOUND"; data: { key: string } }
  | { type: "NOT_GRANTED"; data: { key: string } }
  | { type: "NO_VALUE"; data: { key: string } }
  | { type: "INVALID_ENV_NAME"; data: { name: string } };

export type SecretWithAgents = SecretDto & { agentSlugs: string[] };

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

  async getByKey(key: string): Promise<Result<SecretWithAgents, SecretError>> {
    const [row] = await this.deps.database
      .select()
      .from(secretTable)
      .where(eq(secretTable.key, key));
    if (row === undefined) return err({ type: "SECRET_NOT_FOUND" });
    return this.get(row.id);
  }

  async create(input: {
    key: string;
    description: string;
    agentIds: string[];
  }): Promise<Result<SecretWithAgents, SecretError>> {
    const missing = await this.#missingAgents(input.agentIds);
    if (missing) return err({ type: "AGENT_NOT_FOUND" });
    const id = randomUUID();
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx.insert(secretTable).values({
          id,
          key: input.key,
          description: input.description,
        });
        if (input.agentIds.length > 0) {
          await tx
            .insert(secretAgentTable)
            .values(
              input.agentIds.map((agentId) => ({ secretId: id, agentId })),
            )
            .onConflictDoNothing();
        }
      });
    } catch (error) {
      if (uniqueViolation(error) === "secret_key_key") {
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
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const { description, grant = [], revoke = [] } = changes;
    if (grant.length > 0 && (await this.#missingAgents(grant))) {
      return err({ type: "AGENT_NOT_FOUND" });
    }
    await this.deps.database.transaction(async (tx) => {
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
          .values(grant.map((agentId) => ({ secretId: id, agentId })))
          .onConflictDoNothing();
      }
    });
    return this.get(id);
  }

  async declare(input: {
    key: string;
    description: string | undefined;
    agentIds: string[];
  }): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.getByKey(input.key);
    if (existing.isErr()) {
      const created = await this.create({
        key: input.key,
        description: input.description ?? "",
        agentIds: input.agentIds,
      });
      if (created.isErr() && created.error.type === "KEY_TAKEN") {
        return this.declare(input);
      }
      return created;
    }
    return this.update(existing.value.id, {
      description: input.description,
      grant: input.agentIds,
    });
  }

  async grant(
    secretId: string,
    agentId: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(secretId);
    if (existing.isErr()) return existing;
    if (await this.#missingAgents([agentId])) {
      return err({ type: "AGENT_NOT_FOUND" });
    }
    await this.deps.database
      .insert(secretAgentTable)
      .values({ secretId, agentId })
      .onConflictDoNothing();
    return this.get(secretId);
  }

  async revoke(
    secretId: string,
    agentId: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(secretId);
    if (existing.isErr()) return existing;
    await this.deps.database
      .delete(secretAgentTable)
      .where(
        and(
          eq(secretAgentTable.secretId, secretId),
          eq(secretAgentTable.agentId, agentId),
        ),
      );
    return this.get(secretId);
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
    const rows = await this.deps.database
      .select({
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
      .where(inArray(secretTable.key, keys));
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const values = new Map<string, string>();
    for (const key of keys) {
      const row = byKey.get(key);
      if (row === undefined) {
        return err({ type: "SECRET_NOT_FOUND", data: { key } });
      }
      if (row.grantedTo === null) {
        return err({ type: "NOT_GRANTED", data: { key } });
      }
      if (row.value === null) return err({ type: "NO_VALUE", data: { key } });
      const value = this.deps.secretCipher.decrypt(row.value, row.id);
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

  async resolveForTrigger(triggerId: string): Promise<Record<string, string>> {
    const rows = await this.deps.database
      .select({
        id: secretTable.id,
        key: secretTable.key,
        value: secretTable.value,
      })
      .from(secretTriggerTable)
      .innerJoin(secretTable, eq(secretTable.id, secretTriggerTable.secretId))
      .where(eq(secretTriggerTable.triggerId, triggerId));
    const values: Record<string, string> = {};
    for (const row of rows) {
      if (row.value === null) continue;
      const value = this.deps.secretCipher.decrypt(row.value, row.id);
      this.redactor.add(row.key, value);
      values[row.key] = value;
    }
    return values;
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
              secretId: secretAgentTable.secretId,
              agentId: agentTable.id,
              slug: agentTable.slug,
            })
            .from(secretAgentTable)
            .innerJoin(agentTable, eq(agentTable.id, secretAgentTable.agentId))
            .where(inArray(secretAgentTable.secretId, ids))
            .orderBy(asc(agentTable.slug));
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
        key: row.key,
        description: row.description,
        valueSetAt: row.valueSetAt,
        agentIds: own.map((grant) => grant.agentId),
        agentSlugs: own.map((grant) => grant.slug),
        triggerNames: triggerGrants
          .filter((grant) => grant.secretId === row.id)
          .map((grant) => grant.name),
        createdAt: row.createdAt,
      };
    });
  }

  async #missingAgents(agentIds: string[]): Promise<boolean> {
    const unique = [...new Set(agentIds)];
    if (unique.length === 0) return false;
    const rows = await this.deps.database
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(inArray(agentTable.id, unique));
    return rows.length !== unique.length;
  }
}

export function toSecretDto(secret: SecretWithAgents): SecretDto {
  return {
    id: secret.id,
    key: secret.key,
    description: secret.description,
    valueSetAt: secret.valueSetAt,
    agentIds: secret.agentIds,
    triggerNames: secret.triggerNames,
    createdAt: secret.createdAt,
  };
}

function uniqueViolation(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const { code, constraint } = cause as { code?: string; constraint?: string };
  return code === "23505" ? constraint : undefined;
}
