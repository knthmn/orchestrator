import { randomUUID, timingSafeEqual } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  ENV_NAME_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
  type SecretCreatePreviewInput,
  type SecretReachPreviewInput,
  type SecretReachPreviewDto,
} from "@/definitions/secret.defn";
import { ancestorIds, isWithin } from "@/lib/scopeTree";
import { unsupportedGrants } from "@/lib/secretGrants";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import { scopeTable } from "@/server/database/scope.schema";
import {
  secretAgentTable,
  secretReachChangeTable,
  secretTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookTable } from "@/server/database/webhook.schema";
import { Redactor } from "@/server/secrets/Redactor";

import {
  descendantSecretScopes,
  secretReachColumns,
  planSecretCreation,
  planSecretReach,
} from "./secretReach";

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
  | { type: "STALE_PREVIEW" }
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
    const ownScopeId = visible[0];
    if (ownScopeId === undefined) return [];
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
      .where(
        and(
          inArray(secretTable.scopeId, visible),
          or(
            eq(secretTable.scopeId, ownScopeId),
            eq(secretTable.includeChildScopes, true),
          ),
        ),
      )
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
    if (
      row === undefined ||
      (!row.includeChildScopes && row.scopeId !== scopeId)
    )
      return err({ type: "SECRET_NOT_FOUND" });
    return this.get(row.id);
  }

  async wouldShadow(
    scopeId: string,
    key: string,
  ): Promise<SecretWithAgents | undefined> {
    if ((await this.find(scopeId, key)).isOk()) return undefined;
    const [, ...above] = await this.deps.scopes.ancestorIds(scopeId);
    const row = await this.#nearestRow(above, key);
    if (!row?.includeChildScopes) return undefined;
    const found = await this.get(row.id);
    return found.isOk() ? found.value : undefined;
  }

  async visibleScopeIds(scopeId: string, key: string): Promise<string[]> {
    const visible = await this.deps.scopes.ancestorIds(scopeId);
    const rows = await this.deps.database
      .select({
        scopeId: secretTable.scopeId,
        includeChildScopes: secretTable.includeChildScopes,
      })
      .from(secretTable)
      .where(
        and(eq(secretTable.key, key), inArray(secretTable.scopeId, visible)),
      );
    return visible.filter((id) =>
      rows.some(
        (row) =>
          row.scopeId === id && (id === scopeId || row.includeChildScopes),
      ),
    );
  }

  async previewCreate(input: SecretCreatePreviewInput) {
    if ((await this.deps.scopes.get(input.scopeId)).isErr())
      return err({ type: "SCOPE_NOT_FOUND" } as const);
    return ok(
      await this.deps.database.transaction(
        async (tx) => (await planSecretCreation(tx, input, false)).preview,
        { isolationLevel: "repeatable read", accessMode: "read only" },
      ),
    );
  }

  async create(input: {
    scopeId?: string | undefined;
    key: string;
    includeChildScopes?: boolean | undefined;
    previewToken?: string | undefined;
    description: string;
    agentIds: string[];
    granter?: SecretGranter;
  }): Promise<Result<SecretWithAgents, SecretError>> {
    const scopeId = input.scopeId ?? (await this.deps.scopes.root()).id;
    if ((await this.deps.scopes.get(scopeId)).isErr()) {
      return err({ type: "SCOPE_NOT_FOUND" });
    }
    const id = randomUUID();
    try {
      const result = await this.deps.database.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`secret_key:${input.key}`}, 0))`,
        );
        const agents = await this.#lockAgents(
          tx,
          input.agentIds,
          input.granter,
        );
        const source = this.#source(input.granter, agents);
        if (
          input.granter &&
          "agentId" in input.granter &&
          input.includeChildScopes
        )
          return { type: "GRANT_FORBIDDEN" } as const;
        if (input.granter && "userId" in input.granter) {
          const plan = await planSecretCreation(
            tx,
            {
              scopeId,
              key: input.key,
              agentIds: input.agentIds,
              includeChildScopes: input.includeChildScopes ?? false,
            },
            true,
          );
          if (
            (input.previewToken !== undefined || plan.requiresPreview) &&
            !matchesPreview(input.previewToken, plan.preview.previewToken)
          )
            return { type: "STALE_PREVIEW" } as const;
        }
        const outside = await this.#checkAgents(
          scopeId,
          input.includeChildScopes ?? false,
          input.agentIds,
          tx,
          agents,
        );
        if (outside) return outside;
        await tx.insert(secretTable).values({
          id,
          scopeId,
          key: input.key,
          includeChildScopes: input.includeChildScopes ?? false,
          description: input.description,
        });
        if (input.granter && "userId" in input.granter)
          await tx.insert(secretReachChangeTable).values({
            secretId: id,
            actorId: input.granter.userId,
            actorName: input.granter.name,
            includeChildScopes: input.includeChildScopes ?? false,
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

  async previewReach(
    input: SecretReachPreviewInput,
  ): Promise<Result<SecretReachPreviewDto, SecretError>> {
    return this.deps.database.transaction(
      async (tx) => {
        const [row] = await tx
          .select(secretReachColumns)
          .from(secretTable)
          .where(eq(secretTable.id, input.secretId));
        if (!row) return err({ type: "SECRET_NOT_FOUND" } as const);
        return ok(await planSecretReach(tx, row, input));
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async update(
    id: string,
    changes: {
      includeChildScopes?: boolean | undefined;
      previewToken?: string | undefined;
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
      const source = this.#source(granter, agents);
      const [locked] = await tx
        .select(secretReachColumns)
        .from(secretTable)
        .where(eq(secretTable.id, id))
        .for("update");
      if (!locked) return { type: "SECRET_NOT_FOUND" } as const;
      const includeChildren =
        changes.includeChildScopes ?? locked.includeChildScopes;
      if (changes.includeChildScopes !== undefined) {
        if (!granter || !("userId" in granter))
          return { type: "GRANT_FORBIDDEN" } as const;
        const plan = await planSecretReach(tx, locked, {
          secretId: id,
          includeChildScopes: includeChildren,
          grant,
          revoke,
        });
        if (!matchesPreview(changes.previewToken, plan.previewToken))
          return { type: "STALE_PREVIEW" } as const;
      }
      const outside = await this.#checkAgents(
        locked.scopeId,
        includeChildren,
        grant,
        tx,
        agents,
      );
      if (outside !== undefined) return outside;
      if (
        includeChildren !== locked.includeChildScopes &&
        granter &&
        "userId" in granter
      ) {
        await tx.insert(secretReachChangeTable).values({
          secretId: id,
          actorId: granter.userId,
          actorName: granter.name,
          includeChildScopes: includeChildren,
        });
        await tx
          .delete(secretAgentTable)
          .where(
            and(
              eq(secretAgentTable.secretId, id),
              inArray(
                secretAgentTable.agentId,
                tx
                  .select({ id: agentTable.id })
                  .from(agentTable)
                  .where(ne(agentTable.scopeId, locked.scopeId)),
              ),
            ),
          );
        await tx
          .delete(secretTriggerTable)
          .where(
            and(
              eq(secretTriggerTable.secretId, id),
              inArray(
                secretTriggerTable.triggerId,
                tx
                  .select({ id: triggerTable.id })
                  .from(triggerTable)
                  .where(ne(triggerTable.scopeId, locked.scopeId)),
              ),
            ),
          );
      }
      await tx
        .update(secretTable)
        .set({
          includeChildScopes: includeChildren,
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
      if (revoke.length > 0 || includeChildren !== locked.includeChildScopes)
        await this.#pruneUnsupported(tx, id);
      return undefined;
    });
    return result === undefined ? this.get(id) : err(result);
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
    const result = await this.deps.database.transaction(async (tx) => {
      const agents = await this.#lockAgents(tx, [agentId], granter);
      const source = this.#source(granter, agents);
      const [locked] = await tx
        .select()
        .from(secretTable)
        .where(eq(secretTable.id, secretId))
        .for("update");
      if (locked === undefined)
        return err({ type: "SECRET_NOT_FOUND" } as const);
      const outside = await this.#checkAgents(
        locked.scopeId,
        locked.includeChildScopes,
        [agentId],
        tx,
        agents,
      );
      if (outside !== undefined) return err(outside);
      const allowed = await this.#mayGrant(
        tx,
        secretId,
        locked.scopeId,
        agentId,
        granter,
        agents,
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
      const agents = await this.#lockAgents(tx, [agentId], granter);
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
          agents,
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

  async #mayGrant(
    tx: Transaction,
    secretId: string,
    scopeId: string,
    targetId: string,
    granter: SecretGranter | undefined,
    agents: ReadonlyMap<string, GrantAgent>,
  ): Promise<boolean | undefined> {
    const target = agents.get(targetId);
    const scopes = await tx
      .select({ id: scopeTable.id, parentId: scopeTable.parentId })
      .from(scopeTable);
    if (target === undefined || !isWithin(scopes, target.scopeId, scopeId))
      return undefined;
    if (granter === undefined || "userId" in granter) return false;
    const agent = agents.get(granter.agentId);
    if (agent === undefined || !agent.managesScope) return undefined;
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

    try {
      await this.deps.database.transaction(async (tx) => {
        const [row] = await tx
          .update(secretTable)
          .set({ scopeId, updatedAt: new Date() })
          .where(eq(secretTable.id, id))
          .returning();
        if (!row) return;
        const inside = row.includeChildScopes
          ? [...descendantSecretScopes(scopes, scopeId)]
          : [scopeId];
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
    const candidates = await tx
      .select({
        id: secretTable.id,
        scopeId: secretTable.scopeId,
        includeChildScopes: secretTable.includeChildScopes,
      })
      .from(secretTable)
      .where(
        inArray(
          secretTable.id,
          tx
            .select({ secretId: secretAgentTable.secretId })
            .from(secretAgentTable)
            .where(eq(secretAgentTable.agentId, agentId)),
        ),
      )
      .orderBy(asc(secretTable.id))
      .for("update");
    const hidden = candidates.filter(
      (secret) =>
        !visibleScopeIds.includes(secret.scopeId) ||
        (!secret.includeChildScopes && secret.scopeId !== visibleScopeIds[0]),
    );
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
    return this.deps.database.transaction(
      async (tx) => {
        const [agent] = await tx
          .select({ scopeId: agentTable.scopeId })
          .from(agentTable)
          .where(eq(agentTable.id, agentId));
        const visible = agent
          ? ancestorIds(
              await tx
                .select({ id: scopeTable.id, parentId: scopeTable.parentId })
                .from(scopeTable),
              agent.scopeId,
            )
          : [];
        const rows = await tx
          .select({
            id: secretTable.id,
            scopeId: secretTable.scopeId,
            key: secretTable.key,
            value: secretTable.value,
            includeChildScopes: secretTable.includeChildScopes,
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
        const authorized: { id: string; key: string; ciphertext: string }[] =
          [];
        for (const key of keys) {
          const row = nearestOf(
            visible,
            rows.filter((candidate) => candidate.key === key),
          );
          if (row === undefined) {
            return err({ type: "SECRET_NOT_FOUND", data: { key } } as const);
          }
          if (
            row.grantedTo === null ||
            (!row.includeChildScopes && row.scopeId !== visible[0])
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
        const visible = ancestorIds(
          await tx
            .select({ id: scopeTable.id, parentId: scopeTable.parentId })
            .from(scopeTable),
          trigger.scopeId,
        );
        const rows = await tx
          .select({
            id: secretTable.id,
            key: secretTable.key,
            scopeId: secretTable.scopeId,
            includeChildScopes: secretTable.includeChildScopes,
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
          if (
            row.value === null ||
            !visible.includes(row.scopeId) ||
            (!row.includeChildScopes && row.scopeId !== trigger.scopeId)
          )
            continue;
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
    const changes =
      ids.length === 0
        ? []
        : await this.deps.database
            .selectDistinctOn([secretReachChangeTable.secretId])
            .from(secretReachChangeTable)
            .where(inArray(secretReachChangeTable.secretId, ids))
            .orderBy(
              asc(secretReachChangeTable.secretId),
              desc(secretReachChangeTable.changedAt),
              desc(secretReachChangeTable.id),
            );
    const latest = new Map(changes.map((change) => [change.secretId, change]));
    return rows.map((row) => {
      const own = grants.filter((grant) => grant.secretId === row.id);
      return {
        id: row.id,
        scopeId: row.scopeId,
        key: row.key,
        description: row.description,
        reachChangedBy: latest.get(row.id)?.actorName ?? null,
        reachChangedAt: latest.get(row.id)?.changedAt ?? null,
        includeChildScopes: row.includeChildScopes,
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
    includeChildScopes: boolean,
    agentIds: string[],
    tx: Transaction,
    agents: ReadonlyMap<string, GrantAgent>,
  ): Promise<SecretError | undefined> {
    const rows: GrantAgent[] = [];
    for (const id of new Set(agentIds)) {
      const agent = agents.get(id);
      if (!agent) return { type: "AGENT_NOT_FOUND" };
      rows.push(agent);
    }
    if (rows.every((row) => row.scopeId === scopeId)) return undefined;
    if (!includeChildScopes) return { type: "AGENT_OUTSIDE_SCOPE" };
    const scopes = await tx
      .select({ id: scopeTable.id, parentId: scopeTable.parentId })
      .from(scopeTable);
    const eligible = descendantSecretScopes(scopes, scopeId);
    return rows.every((row) => eligible.has(row.scopeId))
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

function matchesPreview(
  provided: string | undefined,
  expected: string,
): boolean {
  if (provided === undefined) return false;
  const candidate = Buffer.from(provided);
  const revision = Buffer.from(expected);
  return (
    candidate.length === revision.length && timingSafeEqual(candidate, revision)
  );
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
    reachChangedBy: secret.reachChangedBy,
    reachChangedAt: secret.reachChangedAt,
    includeChildScopes: secret.includeChildScopes,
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
