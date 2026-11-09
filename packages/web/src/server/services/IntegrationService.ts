import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { IntegrationDto } from "@/definitions/integration.defn";
import { INTEGRATION_FIELD_MAX_LENGTH } from "@/definitions/integration.defn";
import { ancestorIds, isWithin } from "@/lib/scopeTree";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { violatedConstraint } from "@/server/database/database";
import {
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { secretTable } from "@/server/database/secret.schema";
import { type IntegrationKind, toolName } from "@/server/integrations/kinds";
import type { AgentRow } from "@/server/services/AgentService";
import {
  type TriggerIntegration,
  webhookUrl,
} from "@/server/services/TriggerService";
import {
  callTool,
  type HandlerOptions,
} from "@/server/triggers/handlerSandbox";

type Deps = Pick<
  Cradle,
  | "database"
  | "scopes"
  | "secrets"
  | "triggers"
  | "desks"
  | "integrationKinds"
  | "logger"
>;

export type IntegrationRow = typeof integrationTable.$inferSelect;

export type IntegrationInput = {
  scopeId: string;
  kind: string;
  credentialKey?: string | null | undefined;
  agentId?: string | null | undefined;
};

export type IntegrationError =
  | { type: "INTEGRATION_NOT_FOUND" }
  | { type: "UNKNOWN_KIND" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "INTEGRATION_EXISTS" }
  | { type: "SECRET_NOT_FOUND"; data: { key: string } }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "AGENT_OUTSIDE_SCOPE" };

export type ToolCallResult = { result: unknown; owned: string[] };

export class IntegrationService {
  fetch: HandlerOptions["fetch"] = undefined;

  constructor(private readonly deps: Deps) {}

  kind(kind: string): IntegrationKind | undefined {
    return this.deps.integrationKinds.find((item) => item.kind === kind);
  }

  async get(id: string): Promise<Result<IntegrationRow, IntegrationError>> {
    const [row] = await this.deps.database
      .select()
      .from(integrationTable)
      .where(eq(integrationTable.id, id));
    return row === undefined ? err({ type: "INTEGRATION_NOT_FOUND" }) : ok(row);
  }

  async create(
    input: IntegrationInput,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const kind = this.kind(input.kind);
    if (kind === undefined) return err({ type: "UNKNOWN_KIND" });
    const scopes = await this.deps.scopes.list();
    const scope = scopes.find((row) => row.id === input.scopeId);
    if (scope === undefined) return err({ type: "SCOPE_NOT_FOUND" });
    const agentId = input.agentId ?? null;
    let agentSlug: string | undefined;
    if (agentId !== null) {
      const [agent] = await this.deps.database
        .select()
        .from(agentTable)
        .where(eq(agentTable.id, agentId));
      if (agent === undefined) return err({ type: "AGENT_NOT_FOUND" });
      if (!isWithin(scopes, agent.scopeId, scope.id)) {
        return err({ type: "AGENT_OUTSIDE_SCOPE" });
      }
      agentSlug = agent.slug;
    }
    const credential = await this.#credentialId(
      scope.id,
      input.credentialKey ?? null,
    );
    if (credential.isErr()) return err(credential.error);
    const id = randomUUID();
    try {
      await this.deps.database.insert(integrationTable).values({
        id,
        scopeId: scope.id,
        agentId,
        kind: kind.kind,
        credentialSecretId: credential.value,
      });
    } catch (error) {
      if (violatedConstraint(error, "23505") !== undefined) {
        return err({ type: "INTEGRATION_EXISTS" });
      }
      throw error;
    }
    for (const spec of kind.handlers) {
      const created = await this.deps.triggers.createForIntegration({
        integrationId: id,
        scopeId: scope.id,
        name: [kind.kind, scope.slug, agentSlug, spec.name]
          .filter((part) => part !== undefined)
          .join("-"),
        allowedHosts: kind.allowedHosts,
        spec,
      });
      if (created.isErr()) {
        await this.deps.triggers.deleteForIntegration(id);
        await this.deps.database
          .delete(integrationTable)
          .where(eq(integrationTable.id, id));
        return err({ type: "SCOPE_NOT_FOUND" });
      }
    }
    await this.#reconfigure(scope.id, agentId);
    return this.get(id);
  }

  async setCredential(
    id: string,
    credentialKey: string | null,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const credential = await this.#credentialId(
      existing.value.scopeId,
      credentialKey,
    );
    if (credential.isErr()) return err(credential.error);
    await this.deps.database
      .update(integrationTable)
      .set({ credentialSecretId: credential.value, updatedAt: new Date() })
      .where(eq(integrationTable.id, id));
    return this.get(id);
  }

  async delete(id: string): Promise<Result<void, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return err(existing.error);
    await this.deps.triggers.deleteForIntegration(id);
    await this.deps.database
      .delete(integrationTable)
      .where(eq(integrationTable.id, id));
    await this.#reconfigure(existing.value.scopeId, existing.value.agentId);
    return ok(undefined);
  }

  async resolve(
    agent: Pick<AgentRow, "id" | "scopeId">,
    kind: string,
  ): Promise<IntegrationRow | undefined> {
    return (await this.#resolveAll(agent)).get(kind);
  }

  async kindsFor(agent: Pick<AgentRow, "id" | "scopeId">): Promise<string[]> {
    return [...(await this.#resolveAll(agent)).keys()].filter(
      (kind) => this.kind(kind) !== undefined,
    );
  }

  async credentialValue(
    integration: Pick<TriggerIntegration, "kind" | "credentialSecretId">,
  ): Promise<Result<string, string>> {
    if (integration.credentialSecretId === null) {
      return err(
        `The ${integration.kind} integration has no credential. Choose one in Settings > Integrations.`,
      );
    }
    const secret = await this.deps.secrets.valueOf(
      integration.credentialSecretId,
    );
    if (secret?.value == null) {
      return err(
        `The credential of the ${integration.kind} integration has no value. Enter it in Settings > Secrets.`,
      );
    }
    return ok(secret.value);
  }

  async callTool(
    agent: AgentRow,
    kindName: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<Result<ToolCallResult, string>> {
    const kind = this.kind(kindName);
    const tool = kind?.tools.find((item) => item.name === toolName);
    if (kind === undefined || tool === undefined) {
      return err(`The server has no ${kindName} tool named ${toolName}.`);
    }
    const integration = await this.resolve(agent, kind.kind);
    if (integration === undefined) {
      return err(
        `Your scope has no ${kind.name} integration. Ask the user to add one.`,
      );
    }
    const credential = await this.credentialValue(integration);
    if (credential.isErr()) return err(credential.error);
    const redact = (text: string) => this.deps.secrets.redactor.redact(text);
    const outcome = await callTool(
      tool.source,
      args,
      {
        credential: credential.value,
        sender: { slug: agent.slug, name: agent.name },
      },
      {
        allowedHosts: kind.allowedHosts,
        redact,
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
    );
    if (outcome.type === "error") {
      const log = outcome.log
        .map((entry) =>
          entry.type === "console"
            ? entry.text
            : entry.type === "fetch"
              ? `${entry.method} ${entry.url} ${entry.status === undefined ? (entry.error ?? "") : String(entry.status)}`
              : "",
        )
        .filter((line) => line !== "");
      return err(
        [outcome.message, ...(log.length === 0 ? [] : ["Log:", ...log])].join(
          "\n",
        ),
      );
    }
    const owned = outcome.value.owned.filter(
      (ref) => ref !== "" && ref.length <= INTEGRATION_FIELD_MAX_LENGTH,
    );
    if (owned.length > 0) {
      const now = new Date();
      await this.deps.database
        .insert(integrationObjectTable)
        .values(
          owned.map((objectRef) => ({
            integrationId: integration.id,
            objectRef,
            agentId: agent.id,
            ownedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [
            integrationObjectTable.integrationId,
            integrationObjectTable.objectRef,
          ],
          set: { agentId: agent.id, ownedAt: now },
        });
    }
    const result = JSON.parse(
      redact(JSON.stringify(outcome.value.result ?? null)),
    ) as unknown;
    return ok({ result, owned });
  }

  async owner(
    integrationId: string,
    objectRef: string,
  ): Promise<{ agentId: string; ownedAt: Date } | undefined> {
    const [row] = await this.deps.database
      .select({
        agentId: integrationObjectTable.agentId,
        ownedAt: integrationObjectTable.ownedAt,
      })
      .from(integrationObjectTable)
      .where(
        and(
          eq(integrationObjectTable.integrationId, integrationId),
          eq(integrationObjectTable.objectRef, objectRef),
        ),
      );
    return row;
  }

  async list(origin: string): Promise<IntegrationDto[]> {
    const rows = await this.deps.database
      .select({
        integration: integrationTable,
        agent: {
          id: agentTable.id,
          slug: agentTable.slug,
          name: agentTable.name,
        },
        secret: {
          key: secretTable.key,
          scopeId: secretTable.scopeId,
          valueSetAt: secretTable.valueSetAt,
        },
      })
      .from(integrationTable)
      .leftJoin(agentTable, eq(agentTable.id, integrationTable.agentId))
      .leftJoin(
        secretTable,
        eq(secretTable.id, integrationTable.credentialSecretId),
      )
      .orderBy(asc(integrationTable.kind), asc(integrationTable.createdAt));
    const triggers = await this.deps.triggers.forIntegrations(
      rows.map((row) => row.integration.id),
    );
    return rows.map(({ integration, agent, secret }) => {
      const kind = this.kind(integration.kind);
      return {
        id: integration.id,
        scopeId: integration.scopeId,
        kind: integration.kind,
        kindName: kind?.name ?? integration.kind,
        agent,
        credential:
          secret === null
            ? null
            : {
                key: secret.key,
                scopeId: secret.scopeId,
                valueSet: secret.valueSetAt !== null,
              },
        credentialDescription: kind?.credential.description ?? "",
        handlers: (kind?.handlers ?? []).map((spec) => {
          const trigger = triggers.find(
            (item) =>
              item.integrationId === integration.id &&
              item.integrationHandler === spec.name,
          );
          return {
            name: spec.name,
            type: spec.type,
            purpose: spec.purpose,
            triggerId: trigger?.id ?? null,
            webhookUrl:
              trigger?.webhook == null
                ? null
                : webhookUrl(origin, trigger.webhook.token),
            paused: trigger?.pausedAt != null,
            lastRunAt: trigger?.lastRunAt ?? null,
            lastRunStatus: trigger?.lastRunStatus ?? null,
          };
        }),
        tools: (kind?.tools ?? []).map((tool) => ({
          name: toolName(integration.kind, tool.name),
          description: tool.description,
        })),
        createdAt: integration.createdAt,
      };
    });
  }

  async #resolveAll(
    agent: Pick<AgentRow, "id" | "scopeId">,
  ): Promise<Map<string, IntegrationRow>> {
    const chain = ancestorIds(await this.deps.scopes.list(), agent.scopeId);
    const [own, inherited] = await Promise.all([
      this.deps.database
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.agentId, agent.id)),
      this.deps.database
        .select()
        .from(integrationTable)
        .where(
          and(
            isNull(integrationTable.agentId),
            inArray(integrationTable.scopeId, chain),
          ),
        ),
    ]);
    const resolved = new Map<string, IntegrationRow>();
    for (const row of own) resolved.set(row.kind, row);
    for (const scopeId of chain) {
      for (const row of inherited) {
        if (row.scopeId === scopeId && !resolved.has(row.kind)) {
          resolved.set(row.kind, row);
        }
      }
    }
    return resolved;
  }

  async #credentialId(
    scopeId: string,
    key: string | null,
  ): Promise<Result<string | null, IntegrationError>> {
    if (key === null) return ok(null);
    const secret = await this.deps.secrets.nearest(scopeId, key);
    return secret.isOk()
      ? ok(secret.value.id)
      : err({ type: "SECRET_NOT_FOUND", data: { key } });
  }

  async #reconfigure(scopeId: string, agentId: string | null): Promise<void> {
    const scopes = await this.deps.scopes.list();
    const inside = scopes
      .filter((scope) => isWithin(scopes, scope.id, scopeId))
      .map((scope) => scope.id);
    const agents = await this.deps.database
      .select()
      .from(agentTable)
      .where(
        and(
          agentId === null
            ? inArray(agentTable.scopeId, inside)
            : eq(agentTable.id, agentId),
          isNull(agentTable.archivedAt),
        ),
      );
    for (const agent of agents) {
      await this.deps.desks.applySettings(agent);
    }
  }
}
