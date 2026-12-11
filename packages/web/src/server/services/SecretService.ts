import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  ENV_NAME_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
} from "@/definitions/secret.defn";
import { isWithin } from "@/lib/scopeTree";
import { unsupportedGrants } from "@/lib/secretGrants";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import { integrationTable } from "@/server/database/integration.schema";
import {
  secretAgentTable,
  secretTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { Redactor } from "@/server/secrets/Redactor";

type Deps = Pick<Cradle, "database" | "secretCipher" | "scopes">;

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
  | { type: "INVALID_VALUE" }
  | { type: "USED_BY_INTEGRATION"; data: { kind: string } };

export type SecretResolveError =
  | { type: "SECRET_NOT_FOUND"; data: { key: string } }
  | { type: "NOT_GRANTED"; data: { key: string } }
  | { type: "NO_VALUE"; data: { key: string } }
  | { type: "INVALID_ENV_NAME"; data: { name: string } };

export type SecretWithAgents = SecretDto & { agentAddresses: string[] };

export type GrantedSecret = SecretWithAgents & { shadowed: boolean };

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

  async listForAgent(agentId: string): Promise<GrantedSecret[]> {
    const visible = await this.#agentScopes(agentId);
    if (visible.length === 0) return [];
    const rows = await this.deps.database
      .selectDistinct({ secret: secretTable })
      .from(secretTable)
      .innerJoin(
        secretAgentTable,
        and(
          eq(secretAgentTable.secretId, secretTable.id),
          eq(secretAgentTable.agentId, agentId),
        ),
      )
      .where(inArray(secretTable.scopeId, visible))
      .orderBy(asc(secretTable.key));
    const granted = await this.#withAgents(rows.map((row) => row.secret));
    const keys = [...new Set(granted.map((secret) => secret.key))];
    const nearest = new Map<string, string>();
    for (const key of keys) {
      const found = await this.#nearestRow(visible, key);
      if (found !== undefined) nearest.set(key, found.id);
    }
    return granted.map((secret) => ({
      ...secret,
      shadowed: nearest.get(secret.key) !== secret.id,
    }));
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

  async nearest(
    scopeId: string,
    key: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const row = await this.#nearestRow(
      await this.deps.scopes.ancestorIds(scopeId),
      key,
    );
    if (row === undefined) return err({ type: "SECRET_NOT_FOUND" });
    return this.get(row.id);
  }

  async wouldShadow(
    scopeId: string,
    key: string,
  ): Promise<SecretWithAgents | undefined> {
    if ((await this.find(scopeId, key)).isOk()) return undefined;
    const [, ...above] = await this.deps.scopes.ancestorIds(scopeId);
    const row = await this.#nearestRow(above, key);
    if (row === undefined) return undefined;
    const found = await this.get(row.id);
    return found.isOk() ? found.value : undefined;
  }

  async visibleScopeIds(scopeId: string, key: string): Promise<string[]> {
    const visible = await this.deps.scopes.ancestorIds(scopeId);
    const rows = await this.deps.database
      .select({ scopeId: secretTable.scopeId })
      .from(secretTable)
      .where(
        and(eq(secretTable.key, key), inArray(secretTable.scopeId, visible)),
      );
    return visible.filter((id) => rows.some((row) => row.scopeId === id));
  }

  async create(input: {
    scopeId?: string | undefined;
    key: string;
    description: string;
    agentIds: string[];
    granter?: SecretGranter;
  }): Promise<Result<SecretWithAgents, SecretError>> {
    const scopeId = input.scopeId ?? (await this.deps.scopes.root()).id;
    if ((await this.deps.scopes.get(scopeId)).isErr()) {
      return err({ type: "SCOPE_NOT_FOUND" });
    }
    const outside = await this.#checkAgents(scopeId, input.agentIds);
    if (outside !== undefined) return err(outside);
    const id = randomUUID();
    const source = await this.#source(input.granter);
    try {
      await this.deps.database.transaction(async (tx) => {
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
                ...source,
              })),
            )
            .onConflictDoNothing();
        }
      });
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
    const source = await this.#source(granter);
    const outside = await this.#checkAgents(existing.value.scopeId, grant);
    if (outside !== undefined) return err(outside);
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
          .values(
            [...new Set(grant)].map((agentId) => ({
              secretId: id,
              agentId,
              ...source,
            })),
          )
          .onConflictDoUpdate({
            target: [
              secretAgentTable.secretId,
              secretAgentTable.agentId,
              secretAgentTable.grantedByAgentId,
              secretAgentTable.grantedByUserId,
            ],
            set: { delegated: false },
          });
      }
      if (revoke.length > 0) await this.#pruneUnsupported(tx, id);
    });
    return this.get(id);
  }

  async declare(input: {
    scopeId?: string | undefined;
    key: string;
    description: string | undefined;
    agentIds: string[];
    granter?: SecretGranter;
  }): Promise<Result<SecretWithAgents, SecretError>> {
    const scopeId = input.scopeId ?? (await this.deps.scopes.root()).id;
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
    const outside = await this.#checkAgents(existing.value.scopeId, [agentId]);
    if (outside !== undefined) return err(outside);
    const source = await this.#source(granter);
    const result = await this.deps.database.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, secretId))
        .for("update");
      if (locked === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      const allowed = await this.#mayGrant(
        tx,
        secretId,
        locked.scopeId,
        agentId,
        granter,
      );
      if (allowed === undefined)
        return err({ type: "GRANT_FORBIDDEN" } as const);
      await tx
        .insert(secretAgentTable)
        .values({ secretId, agentId, ...source, delegated: allowed })
        .onConflictDoUpdate({
          target: [
            secretAgentTable.secretId,
            secretAgentTable.agentId,
            secretAgentTable.grantedByAgentId,
            secretAgentTable.grantedByUserId,
          ],
          set: { delegated: sql`${secretAgentTable.delegated} AND ${allowed}` },
        });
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
      const [locked] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, secretId))
        .for("update");
      if (locked === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      if (
        (await this.#mayGrant(
          tx,
          secretId,
          locked.scopeId,
          agentId,
          granter,
        )) === undefined
      )
        return err({ type: "GRANT_FORBIDDEN" } as const);
      await tx
        .delete(secretAgentTable)
        .where(
          and(
            eq(secretAgentTable.secretId, secretId),
            eq(secretAgentTable.agentId, agentId),
          ),
        );
      await this.#pruneUnsupported(tx, secretId);
      return ok(undefined);
    });
    return result.isErr() ? err(result.error) : this.get(secretId);
  }

  async #source(granter: SecretGranter | undefined) {
    if (granter === undefined) return {};
    if ("userId" in granter)
      return { grantedByUserId: granter.userId, grantedByName: granter.name };
    const [agent] = await this.deps.database
      .select({ name: agentTable.name })
      .from(agentTable)
      .where(eq(agentTable.id, granter.agentId));
    return {
      grantedByAgentId: granter.agentId,
      grantedByName: agent?.name ?? null,
    };
  }

  async #mayGrant(
    tx: Transaction,
    secretId: string,
    scopeId: string,
    targetId: string,
    granter: SecretGranter | undefined,
  ): Promise<boolean | undefined> {
    const [target] = await tx
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, targetId));
    const scopes = await this.deps.scopes.list();
    if (target === undefined || !isWithin(scopes, target.scopeId, scopeId))
      return undefined;
    if (granter === undefined || "userId" in granter) return false;
    const [agent] = await tx
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, granter.agentId));
    if (agent === undefined || target === undefined || !agent.managesScope)
      return undefined;
    if (!isWithin(scopes, target.scopeId, agent.scopeId)) return undefined;
    if (isWithin(scopes, scopeId, agent.scopeId)) return false;
    if (!isWithin(scopes, agent.scopeId, scopeId)) return undefined;
    const [held] = await tx
      .select()
      .from(secretAgentTable)
      .where(
        and(
          eq(secretAgentTable.secretId, secretId),
          eq(secretAgentTable.agentId, agent.id),
        ),
      )
      .limit(1);
    return held === undefined ? undefined : true;
  }

  async #pruneUnsupported(tx: Transaction, secretId: string) {
    const grants = await tx
      .select()
      .from(secretAgentTable)
      .where(eq(secretAgentTable.secretId, secretId));
    const removed = unsupportedGrants(grants);
    if (removed.length > 0)
      await tx.delete(secretAgentTable).where(
        inArray(
          secretAgentTable.id,
          removed.map((grant) => grant.id),
        ),
      );
  }

  async move(
    id: string,
    scopeId: string,
  ): Promise<Result<SecretWithAgents, SecretError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const scopes = await this.deps.scopes.list();
    if (!scopes.some((scope) => scope.id === scopeId)) {
      return err({ type: "SCOPE_NOT_FOUND" });
    }
    const inside = scopes
      .filter((scope) => isWithin(scopes, scope.id, scopeId))
      .map((scope) => scope.id);
    const [stranded] = await this.deps.database
      .select({ kind: integrationTable.kind })
      .from(integrationTable)
      .where(
        and(
          or(
            eq(integrationTable.credentialSecretId, id),
            eq(integrationTable.signingSecretId, id),
          ),
          notInArray(integrationTable.scopeId, inside),
        ),
      )
      .limit(1);
    if (stranded !== undefined) {
      return err({ type: "USED_BY_INTEGRATION", data: stranded });
    }
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx
          .update(secretTable)
          .set({ scopeId, updatedAt: new Date() })
          .where(eq(secretTable.id, id));
        const agentsOutside = tx
          .select({ id: agentTable.id })
          .from(agentTable)
          .where(notInArray(agentTable.scopeId, inside));
        await tx
          .delete(secretAgentTable)
          .where(
            and(
              eq(secretAgentTable.secretId, id),
              inArray(secretAgentTable.agentId, agentsOutside),
            ),
          );
        await this.#pruneUnsupported(tx, id);
        const triggersOutside = tx
          .select({ id: triggerTable.id })
          .from(triggerTable)
          .where(notInArray(triggerTable.scopeId, inside));
        await tx
          .delete(secretTriggerTable)
          .where(
            and(
              eq(secretTriggerTable.secretId, id),
              inArray(secretTriggerTable.triggerId, triggersOutside),
            ),
          );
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
    visibleScopeIds: string[],
  ): Promise<void> {
    const hidden = await tx
      .select({ id: secretTable.id })
      .from(secretTable)
      .where(
        and(
          notInArray(secretTable.scopeId, visibleScopeIds),
          inArray(
            secretTable.id,
            tx
              .select({ secretId: secretAgentTable.secretId })
              .from(secretAgentTable)
              .where(eq(secretAgentTable.agentId, agentId)),
          ),
        ),
      )
      .orderBy(asc(secretTable.id))
      .for("update");
    if (hidden.length === 0) return;
    await tx.delete(secretAgentTable).where(
      and(
        eq(secretAgentTable.agentId, agentId),
        inArray(
          secretAgentTable.secretId,
          hidden.map((row) => row.id),
        ),
      ),
    );
    for (const row of hidden) await this.#pruneUnsupported(tx, row.id);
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
    const visible = await this.#agentScopes(agentId);
    const rows = await this.deps.database
      .select({
        id: secretTable.id,
        scopeId: secretTable.scopeId,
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
          inArray(secretTable.scopeId, visible),
        ),
      );
    const values = new Map<string, string>();
    for (const key of keys) {
      const row = nearestOf(
        visible,
        rows.filter((candidate) => candidate.key === key),
      );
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

  async valueOf(
    secretId: string,
  ): Promise<{ key: string; value: string | null } | undefined> {
    const [row] = await this.deps.database
      .select({
        id: secretTable.id,
        key: secretTable.key,
        value: secretTable.value,
      })
      .from(secretTable)
      .where(eq(secretTable.id, secretId));
    if (row === undefined) return undefined;
    if (row.value === null) return { key: row.key, value: null };
    const value = this.deps.secretCipher.decrypt(row.value, row.id);
    this.redactor.add(row.key, value);
    return { key: row.key, value };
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
              id: secretAgentTable.id,
              grantedByAgentId: secretAgentTable.grantedByAgentId,
              grantedByUserId: secretAgentTable.grantedByUserId,
              grantedByName: secretAgentTable.grantedByName,
              delegated: secretAgentTable.delegated,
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

  async #checkAgents(
    scopeId: string,
    agentIds: string[],
  ): Promise<SecretError | undefined> {
    const unique = [...new Set(agentIds)];
    if (unique.length === 0) return undefined;
    const rows = await this.deps.database
      .select({ id: agentTable.id, scopeId: agentTable.scopeId })
      .from(agentTable)
      .where(inArray(agentTable.id, unique));
    if (rows.length !== unique.length) return { type: "AGENT_NOT_FOUND" };
    const scopes = await this.deps.scopes.list();
    return rows.every((row) => isWithin(scopes, row.scopeId, scopeId))
      ? undefined
      : { type: "AGENT_OUTSIDE_SCOPE" };
  }

  async #agentScopes(agentId: string): Promise<string[]> {
    const [agent] = await this.deps.database
      .select({ scopeId: agentTable.scopeId })
      .from(agentTable)
      .where(eq(agentTable.id, agentId));
    return agent === undefined
      ? []
      : this.deps.scopes.ancestorIds(agent.scopeId);
  }

  async #nearestRow(
    visible: string[],
    key: string,
  ): Promise<SecretRow | undefined> {
    if (visible.length === 0) return undefined;
    const rows = await this.deps.database
      .select()
      .from(secretTable)
      .where(
        and(eq(secretTable.key, key), inArray(secretTable.scopeId, visible)),
      );
    return nearestOf(visible, rows);
  }
}

function nearestOf<T extends { scopeId: string }>(
  visible: string[],
  rows: T[],
): T | undefined {
  let best: T | undefined;
  let bestIndex = Infinity;
  for (const row of rows) {
    const index = visible.indexOf(row.scopeId);
    if (index !== -1 && index < bestIndex) {
      best = row;
      bestIndex = index;
    }
  }
  return best;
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
