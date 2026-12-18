import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import {
  and,
  asc,
  exists,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  ConfigInput,
  ConfigProblem,
  ExternalIdentityDto,
  ExternalIdentityInput,
  ExternalIdentityRef,
  IntegrationCommandGrant,
  IntegrationConfigHistoryPage,
  IntegrationDto,
  RecentIntegrationAccountsDto,
} from "@/definitions/integration.defn";
import {
  COMMAND_KINDS,
  INTEGRATION_FIELD_MAX_LENGTH,
} from "@/definitions/integration.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import {
  type Transaction,
  violatedConstraint,
} from "@/server/database/database";
import {
  externalIdentityTable,
  integrationConfigChangeTable,
  integrationCommandGrantTable,
  integrationReachChangeTable,
  integrationObjectTable,
  INTEGRATION_NAME_INDEX,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
} from "@/server/database/integration.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import {
  type ConfigRows,
  configValues,
  connectionHosts,
  parseConfigInput,
  parseResolvedConfig,
  settingHost,
  settingOrigin,
  type StoredConfig,
  storedConfig,
} from "@/server/integrations/config";
import { validateGithubAppCredential } from "@/server/integrations/githubApp";
import type { InboundEvent } from "@/server/integrations/inbound";
import { type IntegrationKind, toolName } from "@/server/integrations/kinds";
import { builtInMintedTypes } from "@/server/integrations/mintedTypes";
import {
  CredentialMinter,
  type IntegrationCredential,
} from "@/server/integrations/minting";
import {
  GMAIL_CLAIM_REF,
  GMAIL_KIND,
  GMAIL_REF,
  GMAIL_REF_EXAMPLE,
  GOOGLE_TOOLS_KEY,
  OAUTH_KIND,
} from "@/server/integrations/oauthKind";
import {
  nearestOwner,
  ownerChain,
  type Route,
  routeEvent,
} from "@/server/integrations/routing";
import {
  reachMachine,
  readToolFile,
  type ToolFile,
} from "@/server/integrations/toolFiles";
import { AGENT_WORK_PATH } from "@/server/machines/Runner";
import type { AgentRow } from "@/server/services/AgentService";
import {
  type TriggerIntegration,
  webhookUrl,
} from "@/server/services/TriggerService";
import {
  callConfig,
  callTool,
  type HandlerOptions,
} from "@/server/triggers/handlerSandbox";
import { publicFetch } from "@/server/triggers/hosts";

import {
  chooseConnection,
  type ConnectionMode,
  freeConnectionName,
} from "./connectionChoice";
import { managesLocal } from "./scopeAuthority";

type AuthMode = "token" | "github_app" | "oauth_account";

type Deps = Pick<
  Cradle,
  | "database"
  | "scopes"
  | "secretCipher"
  | "secrets"
  | "triggers"
  | "desks"
  | "integrationKinds"
  | "logger"
  | "runner"
  | "oauth"
>;

export type IntegrationRow = typeof integrationTable.$inferSelect;

export type IntegrationInput = {
  scopeId: string;
  kind: string;
  name?: string | undefined;
  authMode?: AuthMode | undefined;
  credentialValue?: string | null | undefined;
  signingSecretValue?: string | null | undefined;
  commandGrants?: IntegrationCommandGrant[] | undefined;
  agentId?: string | null | undefined;
  config?: ConfigInput | undefined;
};

export type IntegrationError =
  | { type: "INTEGRATION_NOT_FOUND" }
  | { type: "UNKNOWN_KIND" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "AGENT_OUTSIDE_SCOPE" }
  | { type: "CONFIG_INVALID"; data: ConfigProblem }
  | { type: "INTEGRATION_CHANGED" }
  | { type: "SETTINGS_FORBIDDEN" }
  | { type: "AGENT_ARCHIVED" }
  | { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } };

export type SettingsError =
  | IntegrationError
  | { type: "CONNECTION_CHOICE"; data: { message: string } };

type ConfigActor = typeof integrationConfigChangeTable.$inferInsert.actor;
type Person = Pick<ConfigActor, "id" | "name">;

type IntegrationChanges = {
  name?: string | undefined;
  authMode?: AuthMode | undefined;
  credentialValue?: string | null | undefined;
  signingSecretValue?: string | null | undefined;
  commandGrants?: IntegrationCommandGrant[] | undefined;
  config?: ConfigInput | undefined;
};

export type IdentityError =
  | { type: "UNKNOWN_KIND" }
  | { type: "IDENTITY_EXISTS" }
  | { type: "IDENTITY_NOT_FOUND" };

export type ObjectError =
  | { type: "NO_INTEGRATION"; data: { kind: string } }
  | { type: "CONNECTION_CHOICE"; data: { message: string } }
  | { type: "OWNED_BY_OTHER"; data: { name: string; address: string } }
  | { type: "NOT_OWNED" }
  | { type: "NOT_ALLOWED"; data: { owner: string } }
  | { type: "AGENT_ARCHIVED" }
  | { type: "OTHER_SCOPE" }
  | { type: "OTHER_INTEGRATION" }
  | { type: "INVALID_REF"; data: { kind: string; example: string } };

export type OwnedObject = {
  kind: string;
  connection: string;
  objectRef: string;
  ownedAt: Date;
};

const OWNED_OBJECTS_LIMIT = 100;
const CONFIG_HISTORY_PAGE_SIZE = 20;

export type ToolCallResult = { result: unknown; owned: string[] };

export type RoutedEvent = {
  event: InboundEvent;
  route: Route;
  agent: AgentRow | undefined;
  human: { userId: string; name: string } | undefined;
};

export class IntegrationService {
  fetch: HandlerOptions["fetch"] = undefined;
  readonly minter = new CredentialMinter(builtInMintedTypes);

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
    person?: Person,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const kind = this.kind(input.kind);
    if (kind === undefined) return err({ type: "UNKNOWN_KIND" });
    if (kind.kind === OAUTH_KIND)
      return err({
        type: "CONFIG_INVALID",
        data: { message: "Link an OAuth account by signing in." },
      });
    const found = await this.deps.scopes.get(input.scopeId);
    if (found.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const scope = found.value;
    const agentId = input.agentId ?? null;
    let agentAddress: string | undefined;
    if (agentId !== null) {
      const [agent] = await this.deps.database
        .select()
        .from(agentTable)
        .where(eq(agentTable.id, agentId));
      if (agent === undefined) return err({ type: "AGENT_NOT_FOUND" });
      if (agent.scopeId !== scope.id) {
        return err({ type: "AGENT_OUTSIDE_SCOPE" });
      }
      agentAddress = agent.address;
    }
    const id = randomUUID();
    const authMode = input.authMode ?? "token";
    const invalid = this.#invalidConnection(kind, authMode, input, scope.id);
    if (invalid) return err(invalid);
    const credentialCiphertext = this.#seal(
      id,
      "credential",
      input.credentialValue,
    );
    const signingCiphertext = this.#seal(
      id,
      "signing",
      input.signingSecretValue,
    );
    const config = await this.#resolveConfig(
      kind,
      { id, kind: kind.kind, authMode, credentialCiphertext },
      input.config ?? {},
      {},
    );
    if (config.isErr()) return err(config.error);
    try {
      const created = await this.deps.database.transaction(async (tx) => {
        await tx.insert(integrationTable).values({
          id,
          scopeId: scope.id,
          agentId,
          kind: kind.kind,
          name:
            input.name?.trim() ||
            (await this.freeName(scope.id, kind.kind, kind.name, tx)),
          authMode,
          credentialCiphertext,
          signingCiphertext,
          config: config.value,
        });
        await this.#setCommandGrants(tx, id, input.commandGrants ?? []);
        if (person)
          await tx.insert(integrationReachChangeTable).values({
            integrationId: id,
            actorId: person.id,
            actorName: person.name,
            commandGrants: input.commandGrants ?? [],
          });
        const changes = configChanges(
          id,
          kind,
          {},
          config.value,
          person && { id: person.id, name: person.name, type: "person" },
        );
        if (changes.length > 0)
          await tx.insert(integrationConfigChangeTable).values(changes);
        return ok(undefined);
      });
      if (created.isErr()) return err(created.error);
    } catch (error) {
      if (violatedConstraint(error, "23505") === INTEGRATION_NAME_INDEX) {
        return err({ type: "NAME_TAKEN" });
      }
      throw error;
    }
    for (const spec of kind.handlers) {
      const created = await this.deps.triggers.createForIntegration({
        integrationId: id,
        scopeId: scope.id,
        name: [kind.kind, scope.slug, agentAddress, spec.name]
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
    this.#auditAccess(id, person?.id, scope.id, input.commandGrants ?? []);
    await this.#reconfigure(scope.id, agentId);
    return this.get(id);
  }

  async update(
    id: string,
    changes: IntegrationChanges & {
      expectedConfigRevision?: string | undefined;
    },
    person?: Person,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    if (existing.value.kind === OAUTH_KIND) {
      const owner = await this.deps.oauth.ownerOf(id);
      if (owner && owner.id !== person?.id)
        return err({ type: "NOT_ACCOUNT_OWNER", data: { owner: owner.name } });
    }
    if (
      changes.config !== undefined &&
      changes.expectedConfigRevision !== undefined &&
      changes.expectedConfigRevision !==
        configRevision(
          storedConfig(this.kind(existing.value.kind), existing.value.config),
        )
    ) {
      return err({ type: "INTEGRATION_CHANGED" });
    }
    return this.#updateIntegration(
      existing.value,
      changes,
      person && { id: person.id, name: person.name, type: "person" },
    );
  }

  async readManagerSettings(
    agent: AgentRow,
    kindName: string,
    connection?: string,
  ): Promise<Result<StoredConfig, SettingsError>> {
    const target = await this.#managerSettingsTarget(
      agent,
      kindName,
      connection,
    );
    if (target.isErr()) return err(target.error);
    const { integration, kind } = target.value;
    return ok(markedConfig(kind, integration.config));
  }

  async writeManagerSettings(
    agent: AgentRow,
    kindName: string,
    config: ConfigInput,
    connection?: string,
  ): Promise<Result<StoredConfig, SettingsError>> {
    const target = await this.#managerSettingsTarget(
      agent,
      kindName,
      connection,
    );
    if (target.isErr()) return err(target.error);
    const { integration, kind } = target.value;
    for (const field of Object.keys(config)) {
      if (
        !kind.config?.fields.some(
          (entry) => entry.name === field && entry.managerEditable === true,
        )
      ) {
        return err({
          type: "CONFIG_INVALID",
          data: { field, message: "Agents may not edit this setting." },
        });
      }
    }
    const updated = await this.#updateIntegration(
      integration,
      { config },
      {
        type: "agent",
        id: agent.id,
        name: agent.name,
      },
      agent.scopeId,
    );
    return updated.map((row) => markedConfig(kind, row.config));
  }

  async #managerSettingsTarget(
    agent: AgentRow,
    kindName: string,
    connection: string | undefined,
  ): Promise<
    Result<
      { integration: IntegrationRow; kind: IntegrationKind },
      SettingsError
    >
  > {
    if (!managesLocal(agent, agent.scopeId))
      return err({ type: "SETTINGS_FORBIDDEN" });
    const kind = this.kind(kindName);
    if (kind === undefined) return err({ type: "UNKNOWN_KIND" });
    const connections = await this.deps.database
      .select()
      .from(integrationTable)
      .where(
        and(
          eq(integrationTable.kind, kindName),
          isNull(integrationTable.agentId),
          eq(integrationTable.scopeId, agent.scopeId),
        ),
      )
      .orderBy(asc(integrationTable.name), asc(integrationTable.id));
    const chosen = chooseConnection(connections, connection, kind.name);
    return chosen.isErr()
      ? err({ type: "CONNECTION_CHOICE", data: { message: chosen.error } })
      : ok({ integration: chosen.value, kind });
  }

  async #updateIntegration(
    existing: IntegrationRow,
    changes: IntegrationChanges,
    actor: ConfigActor | undefined,
    managerScopeId?: string,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const { id, scopeId } = existing;
    const kind = this.kind(existing.kind);
    if (kind === undefined) return err({ type: "UNKNOWN_KIND" });
    const authMode = changes.authMode ?? existing.authMode;
    const invalid = this.#invalidConnection(kind, authMode, changes, scopeId);
    if (invalid) return err(invalid);
    if (authMode !== existing.authMode && changes.credentialValue === undefined)
      return err({
        type: "CONFIG_INVALID",
        data: {
          message:
            "Enter a replacement credential when switching authentication modes.",
        },
      });
    const credentialCiphertext =
      changes.credentialValue === undefined
        ? existing.credentialCiphertext
        : this.#seal(id, "credential", changes.credentialValue);
    const signingCiphertext =
      changes.signingSecretValue === undefined
        ? existing.signingCiphertext
        : this.#seal(id, "signing", changes.signingSecretValue);
    if (credentialCiphertext !== existing.credentialCiphertext)
      this.minter.forget(id);
    const before = storedConfig(kind, existing.config);
    if (
      kind.hostSetting !== undefined &&
      changes.config !== undefined &&
      changes.credentialValue === undefined
    ) {
      const rows = parseConfigInput(kind, changes.config);
      const merged = {
        ...configValues(before),
        ...(rows.isOk() ? rows.value : {}),
      };
      if (
        settingHost(kind, merged).isOk() &&
        settingOrigin(kind, merged) !==
          settingOrigin(kind, configValues(before))
      )
        return err({
          type: "CONFIG_INVALID",
          data: {
            message: "Enter the token again when changing the service URL.",
            field: kind.hostSetting.field,
            row: 0,
            column: kind.hostSetting.column,
          },
        });
    }
    const reresolve =
      kind.hostSetting !== undefined &&
      credentialCiphertext !== existing.credentialCiphertext;
    const config =
      changes.config === undefined && !reresolve
        ? ok(before)
        : await this.#resolveConfig(
            kind,
            { id, kind: kind.kind, authMode, credentialCiphertext },
            reresolve
              ? { ...configValues(before), ...changes.config }
              : (changes.config ?? {}),
            before,
          );
    if (config.isErr()) return err(config.error);
    const history = configChanges(id, kind, before, config.value, actor);
    const changedAt = new Date();
    const result = await this.deps.database
      .transaction(
        async (tx): Promise<Result<IntegrationRow, IntegrationError>> => {
          if (actor?.type === "agent" && managerScopeId !== undefined) {
            const [manager] = await tx
              .select({ name: agentTable.name })
              .from(agentTable)
              .where(
                and(
                  eq(agentTable.id, actor.id),
                  eq(agentTable.scopeId, managerScopeId),
                  eq(agentTable.managesScope, true),
                  isNull(agentTable.archivedAt),
                ),
              )
              .for("share");
            if (manager === undefined)
              return err({ type: "SETTINGS_FORBIDDEN" });
          }
          const [row] = await tx
            .update(integrationTable)
            .set({
              ...(changes.name === undefined
                ? {}
                : { name: changes.name.trim() }),
              authMode,
              credentialCiphertext,
              signingCiphertext,
              ...(changes.config === undefined ? {} : { config: config.value }),
              ...(changes.signingSecretValue === undefined
                ? {}
                : {
                    signingSecretIgnoredAt: null,
                    signingSecretRecordedAt: null,
                  }),
              updatedAt: changedAt,
            })
            .where(
              and(
                eq(integrationTable.id, id),
                eq(integrationTable.config, existing.config),
                eq(integrationTable.authMode, existing.authMode),
                sql`${integrationTable.credentialCiphertext} is not distinct from ${existing.credentialCiphertext}`,
                sql`${integrationTable.signingCiphertext} is not distinct from ${existing.signingCiphertext}`,
              ),
            )
            .returning();
          if (row === undefined) return err({ type: "INTEGRATION_CHANGED" });
          if (changes.commandGrants !== undefined)
            await this.#setCommandGrants(tx, id, changes.commandGrants);
          if (changes.commandGrants !== undefined && actor)
            await tx.insert(integrationReachChangeTable).values({
              integrationId: id,
              actorId: actor.id,
              actorName: actor.name,
              commandGrants: changes.commandGrants,
            });
          if (history.length > 0)
            await tx.insert(integrationConfigChangeTable).values(history);
          return ok(row);
        },
      )
      .catch((error: unknown) => {
        if (violatedConstraint(error, "23505") === INTEGRATION_NAME_INDEX)
          return err({ type: "NAME_TAKEN" } as const);
        throw error;
      });
    if (result.isOk() && changes.commandGrants !== undefined)
      this.#auditAccess(id, actor?.id, scopeId, changes.commandGrants);
    return result;
  }

  async setFallbackAgent(
    id: string,
    agentId: string | null,
    person?: Person,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    if (existing.value.kind === OAUTH_KIND) {
      const owner = await this.deps.oauth.ownerOf(id);
      if (owner && owner.id !== person?.id)
        return err({ type: "NOT_ACCOUNT_OWNER", data: { owner: owner.name } });
    }
    return this.deps.database.transaction(async (tx) => {
      const [integration] = await tx
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.id, id))
        .for("update");
      if (integration === undefined || integration.agentId !== null)
        return err({ type: "INTEGRATION_NOT_FOUND" } as const);
      if (agentId !== null) {
        const [agent] = await tx
          .select()
          .from(agentTable)
          .where(eq(agentTable.id, agentId))
          .for("share");
        if (agent === undefined)
          return err({ type: "AGENT_NOT_FOUND" } as const);
        if (agent.scopeId !== integration.scopeId)
          return err({ type: "AGENT_OUTSIDE_SCOPE" } as const);
        if (agent.archivedAt !== null)
          return err({ type: "AGENT_ARCHIVED" } as const);
      }
      const [row] = await tx
        .update(integrationTable)
        .set({ fallbackAgentId: agentId, updatedAt: new Date() })
        .where(eq(integrationTable.id, id))
        .returning();
      return row === undefined
        ? err({ type: "INTEGRATION_NOT_FOUND" } as const)
        : ok(row);
    });
  }

  async setAllowUnknownSenders(
    id: string,
    allow: boolean,
  ): Promise<Result<IntegrationRow, { type: "INTEGRATION_NOT_FOUND" }>> {
    const [row] = await this.deps.database
      .update(integrationTable)
      .set({ allowUnknownSenders: allow, updatedAt: new Date() })
      .where(eq(integrationTable.id, id))
      .returning();
    return row === undefined ? err({ type: "INTEGRATION_NOT_FOUND" }) : ok(row);
  }

  async recentAccounts(
    integrationId: string,
  ): Promise<
    Result<RecentIntegrationAccountsDto, { type: "INTEGRATION_NOT_FOUND" }>
  > {
    const integration = await this.get(integrationId);
    if (integration.isErr() || integration.value.agentId !== null)
      return err({ type: "INTEGRATION_NOT_FOUND" });
    const windowDays = 30;
    const messageLimit = 500;
    const recent = this.deps.database
      .select({
        id: deskMessageTable.id,
        sender: deskMessageTable.sender,
        sentAt: deskMessageTable.sentAt,
      })
      .from(deskMessageTable)
      .orderBy(desc(deskMessageTable.id))
      .limit(messageLimit)
      .as("recent_integration_messages");
    const rows = await this.deps.database
      .select({
        id: sql<string>`${recent.sender}->'externalUser'->>'id'`,
        handle: sql<string | null>`${recent.sender}->'externalUser'->>'handle'`,
        label: sql<
          string | null
        >`${recent.sender}->'externalUser'->>'displayName'`,
      })
      .from(recent)
      .where(
        and(
          sql`${recent.sender}->>'type' = 'external'`,
          sql`${recent.sender}->>'integrationId' = ${integrationId}`,
          sql`${recent.sentAt} >= now() - interval '30 days'`,
        ),
      )
      .orderBy(desc(recent.id));
    const accounts = new Map<
      string,
      RecentIntegrationAccountsDto["accounts"][number]
    >();
    for (const row of rows) {
      if (
        typeof row.id !== "string" ||
        row.id.length === 0 ||
        row.id.length > INTEGRATION_FIELD_MAX_LENGTH ||
        accounts.has(row.id)
      )
        continue;
      const handle = row.handle?.slice(0, INTEGRATION_FIELD_MAX_LENGTH) ?? null;
      accounts.set(row.id, {
        id: row.id,
        handle,
        label: (row.label || handle || row.id).slice(
          0,
          INTEGRATION_FIELD_MAX_LENGTH,
        ),
      });
    }
    return ok({ accounts: [...accounts.values()], windowDays, messageLimit });
  }

  async identities(): Promise<ExternalIdentityDto[]> {
    const rows = await this.deps.database
      .select({
        kind: externalIdentityTable.kind,
        externalUserId: externalIdentityTable.externalUserId,
        handle: externalIdentityTable.handle,
        user: { id: userTable.id, name: userTable.name },
      })
      .from(externalIdentityTable)
      .innerJoin(userTable, eq(userTable.id, externalIdentityTable.userId))
      .orderBy(
        asc(externalIdentityTable.kind),
        asc(externalIdentityTable.createdAt),
      );
    return rows;
  }

  async addIdentity(
    userId: string,
    input: ExternalIdentityInput,
  ): Promise<Result<ExternalIdentityDto, IdentityError>> {
    if (this.kind(input.kind) === undefined) {
      return err({ type: "UNKNOWN_KIND" });
    }
    const [row] = await this.deps.database
      .insert(externalIdentityTable)
      .values({
        kind: input.kind,
        externalUserId: input.externalUserId,
        userId,
        handle: input.handle ?? null,
      })
      .onConflictDoNothing()
      .returning();
    if (row === undefined) return err({ type: "IDENTITY_EXISTS" });
    const added = (await this.identities()).find(
      (item) =>
        item.kind === row.kind && item.externalUserId === row.externalUserId,
    );
    return added === undefined
      ? err({ type: "IDENTITY_NOT_FOUND" })
      : ok(added);
  }

  async removeIdentity(
    ref: ExternalIdentityRef,
  ): Promise<Result<void, { type: "IDENTITY_NOT_FOUND" }>> {
    const deleted = await this.deps.database
      .delete(externalIdentityTable)
      .where(
        and(
          eq(externalIdentityTable.kind, ref.kind),
          eq(externalIdentityTable.externalUserId, ref.externalUserId),
        ),
      )
      .returning();
    return deleted.length === 0
      ? err({ type: "IDENTITY_NOT_FOUND" })
      : ok(undefined);
  }

  async delete(id: string): Promise<Result<void, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return err(existing.error);
    await this.deps.triggers.deleteForIntegration(id);
    await this.deps.database
      .delete(integrationTable)
      .where(eq(integrationTable.id, id));
    this.minter.forget(id);
    await this.#reconfigure(existing.value.scopeId, existing.value.agentId);
    return ok(undefined);
  }

  async eligibleConnections(
    agent: Pick<AgentRow, "id" | "scopeId">,
    kind: string | undefined,
    mode: ConnectionMode,
  ): Promise<IntegrationRow[]> {
    const native = await this.deps.database
      .select()
      .from(integrationTable)
      .where(
        and(
          kind === undefined ? undefined : eq(integrationTable.kind, kind),
          eq(integrationTable.scopeId, agent.scopeId),
          or(
            isNull(integrationTable.agentId),
            eq(integrationTable.agentId, agent.id),
          ),
        ),
      )
      .orderBy(asc(integrationTable.name), asc(integrationTable.id));
    if (mode !== "command" || native.length === 0) return native;
    const grants = await this.deps.database
      .select({ id: integrationCommandGrantTable.integrationId })
      .from(integrationCommandGrantTable)
      .where(
        and(
          eq(integrationCommandGrantTable.scopeId, agent.scopeId),
          inArray(
            integrationCommandGrantTable.integrationId,
            native.map((row) => row.id),
          ),
        ),
      );
    const granted = new Set(grants.map((row) => row.id));
    return native.filter((row) => granted.has(row.id));
  }

  async chooseConnection(
    agent: Pick<AgentRow, "id" | "scopeId">,
    kindName: string,
    mode: ConnectionMode,
    requested: string | undefined,
  ): Promise<Result<IntegrationRow, string>> {
    const service = this.kind(kindName)?.name ?? kindName;
    const eligible = await this.eligibleConnections(agent, kindName, mode);
    return chooseConnection(
      eligible,
      requested,
      service,
      mode === "command"
        ? await this.eligibleConnections(agent, kindName, "native")
        : [],
    );
  }

  async kindsFor(agent: Pick<AgentRow, "id" | "scopeId">): Promise<string[]> {
    const reached = await this.eligibleConnections(agent, undefined, "native");
    const kinds = [...new Set(reached.map((row) => row.kind))].filter(
      (kind) => kind !== OAUTH_KIND && this.kind(kind) !== undefined,
    );
    const connections = reached.filter((row) => row.kind === OAUTH_KIND);
    if (connections.length === 0) return kinds;
    const [google] = await this.deps.database
      .select({ id: oauthAccountTable.integrationId })
      .from(oauthAccountTable)
      .innerJoin(oauthAppTable, eq(oauthAppTable.id, oauthAccountTable.appId))
      .where(
        and(
          eq(oauthAppTable.provider, "google"),
          inArray(
            oauthAccountTable.integrationId,
            connections.map((row) => row.id),
          ),
        ),
      )
      .limit(1);
    return [
      ...kinds,
      OAUTH_KIND,
      ...(google === undefined ? [] : [GOOGLE_TOOLS_KEY]),
    ];
  }

  freeName(scopeId: string, kind: string, base: string, tx?: Transaction) {
    return freeConnectionName(tx ?? this.deps.database, scopeId, kind, base);
  }

  async reconfigureScope(scopeId: string): Promise<void> {
    await this.#reconfigure(scopeId, null);
  }

  async credential(
    integration: Pick<
      TriggerIntegration,
      "id" | "kind" | "authMode" | "credentialCiphertext"
    >,
  ): Promise<Result<IntegrationCredential, string>> {
    if (integration.credentialCiphertext === null)
      return err(
        `The ${integration.kind} integration has no credential. Enter it in Settings > Integrations.`,
      );
    const value = this.deps.secretCipher.decrypt(
      integration.credentialCiphertext,
      `${integration.id}:credential`,
    );
    if (integration.authMode === "token") {
      this.deps.secrets.redactor.add(integration.kind, value);
      return ok({ token: value });
    }
    if (
      integration.authMode !== "github_app" ||
      this.kind(integration.kind)?.credential.minted !== "github_app"
    )
      return err("Unsupported integration authentication mode.");
    const key = integration.kind;
    const { redactor } = this.deps.secrets;
    const minted = await this.minter.credential({
      integrationId: integration.id,
      typeName: "github_app",
      value,
      fetch: this.fetch ?? publicFetch,
      redaction: {
        add: (token) => {
          redactor.add(key, token);
        },
        remove: (token) => {
          redactor.remove(token);
        },
      },
    });
    return minted.mapErr((message) =>
      this.deps.secrets.redactor.redact(message),
    );
  }

  async routeTarget(
    receiving: TriggerIntegration,
    routingKey: string,
  ): Promise<
    | { type: "found"; integration: TriggerIntegration }
    | { type: "no match" }
    | { type: "not minted" }
  > {
    const typeName = this.kind(receiving.kind)?.credential.minted;
    if (typeName === undefined) {
      return { type: "found", integration: receiving };
    }
    const own = await this.credential(receiving);
    const account = own.isOk() ? own.value.account : undefined;
    if (!own.isOk() || account === undefined) return { type: "not minted" };
    if (own.value.routingKey === routingKey) {
      return { type: "found", integration: receiving };
    }
    const rows = await this.deps.database
      .select()
      .from(integrationTable)
      .where(
        and(
          eq(integrationTable.kind, receiving.kind),
          ne(integrationTable.id, receiving.id),
          eq(integrationTable.scopeId, receiving.scopeId),
        ),
      )
      .orderBy(asc(integrationTable.createdAt), asc(integrationTable.id));
    for (const row of rows) {
      if (row.credentialCiphertext === null || row.authMode !== "github_app")
        continue;
      const value = this.deps.secretCipher.decrypt(
        row.credentialCiphertext,
        `${row.id}:credential`,
      );
      if (this.minter.routingKey(typeName, value) !== routingKey) {
        continue;
      }
      const credential = await this.credential(row);
      if (credential.isErr()) {
        this.deps.logger.warn(
          { integrationId: row.id, error: credential.error },
          "An integration that matches a routing key could not mint its credential",
        );
        continue;
      }
      if (
        credential.value.routingKey === routingKey &&
        credential.value.account?.id === account.id
      ) {
        return { type: "found", integration: row };
      }
    }
    return { type: "no match" };
  }

  async verifyCredentialKey(): Promise<void> {
    const rows = await this.deps.database
      .select({
        id: integrationTable.id,
        credentialCiphertext: integrationTable.credentialCiphertext,
        signingCiphertext: integrationTable.signingCiphertext,
      })
      .from(integrationTable);
    for (const row of rows) {
      if (row.credentialCiphertext !== null)
        this.deps.secretCipher.decrypt(
          row.credentialCiphertext,
          `${row.id}:credential`,
        );
      if (row.signingCiphertext !== null)
        this.deps.secretCipher.decrypt(
          row.signingCiphertext,
          `${row.id}:signing`,
        );
    }
  }

  signingSecretValue(
    integration: Pick<TriggerIntegration, "id" | "signingCiphertext">,
  ): string | undefined {
    return integration.signingCiphertext === null
      ? undefined
      : this.deps.secretCipher.decrypt(
          integration.signingCiphertext,
          `${integration.id}:signing`,
        );
  }

  async recordSigningSecret(
    integration: Pick<TriggerIntegration, "id">,
    value: string,
  ): Promise<Result<{ outcome: "recorded" | "already set" }, string>> {
    if (!value.trim() || value.length > 8192)
      return err("The verification secret is invalid.");
    const now = new Date();
    const [saved] = await this.deps.database
      .update(integrationTable)
      .set({
        signingCiphertext: this.#seal(integration.id, "signing", value),
        signingSecretRecordedAt: now,
        signingSecretIgnoredAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(integrationTable.id, integration.id),
          isNull(integrationTable.signingCiphertext),
        ),
      )
      .returning({ id: integrationTable.id });
    if (saved) return ok({ outcome: "recorded" });
    await this.deps.database
      .update(integrationTable)
      .set({ signingSecretIgnoredAt: now })
      .where(eq(integrationTable.id, integration.id));
    return ok({ outcome: "already set" });
  }

  async resetSigningSecret(
    id: string,
  ): Promise<
    Result<
      void,
      { type: "INTEGRATION_NOT_FOUND" } | { type: "SIGNING_SECRET_NOT_SET" }
    >
  > {
    const existing = await this.get(id);
    if (existing.isErr()) return err({ type: "INTEGRATION_NOT_FOUND" });
    if (existing.value.signingCiphertext === null)
      return err({ type: "SIGNING_SECRET_NOT_SET" });
    await this.deps.database
      .update(integrationTable)
      .set({
        signingCiphertext: null,
        signingSecretIgnoredAt: null,
        signingSecretRecordedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(integrationTable.id, id));
    return ok(undefined);
  }

  async revealSigningSecret(
    id: string,
  ): Promise<
    Result<
      { value: string },
      { type: "INTEGRATION_NOT_FOUND" } | { type: "SIGNING_SECRET_NOT_SET" }
    >
  > {
    const existing = await this.get(id);
    if (existing.isErr()) return err({ type: "INTEGRATION_NOT_FOUND" });
    if (existing.value.signingSecretRecordedAt === null)
      return err({ type: "SIGNING_SECRET_NOT_SET" });
    const value = this.signingSecretValue(existing.value);
    return value === undefined
      ? err({ type: "SIGNING_SECRET_NOT_SET" })
      : ok({ value });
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
    const { connection: requested, ...toolArgs } = args;
    const chosen =
      agent.archivedAt === null
        ? await this.chooseConnection(
            agent,
            kind.kind,
            "native",
            typeof requested === "string" ? requested : undefined,
          )
        : err("Archived agents cannot use integrations.");
    const integration = chosen.isOk() ? chosen.value : undefined;
    const audit = (outcome: "allowed" | "denied" | "failed" | "succeeded") => {
      this.deps.logger.info(
        {
          actorId: agent.id,
          scopeId: agent.scopeId,
          integrationId: integration?.id,
          operation: tool.name,
          kind: kind.kind,
          mode: "native",
          outcome,
        },
        "Integration native tool request",
      );
    };
    if (chosen.isErr() || integration === undefined) {
      audit("denied");
      return err(chosen.isErr() ? chosen.error : "No connection.");
    }
    audit("allowed");
    const files = await this.#readFiles(agent, tool.files ?? {}, toolArgs);
    if (typeof files === "string") {
      audit("failed");
      return err(files);
    }
    const stillAuthorized = async () => {
      const [liveAgent] = await this.deps.database
        .select({ id: agentTable.id, scopeId: agentTable.scopeId })
        .from(agentTable)
        .where(and(eq(agentTable.id, agent.id), isNull(agentTable.archivedAt)));
      if (!liveAgent || liveAgent.scopeId !== agent.scopeId) return false;
      const current = (
        await this.eligibleConnections(liveAgent, kind.kind, "native")
      ).find((row) => row.id === integration.id);
      return (
        current?.id === integration.id &&
        current.authMode === integration.authMode &&
        current.credentialCiphertext === integration.credentialCiphertext
      );
    };
    const accessChanged = () => {
      audit("denied");
      return err("Integration access changed while preparing this tool call.");
    };
    if (!(await stillAuthorized())) return accessChanged();
    const credential = await this.credential(integration);
    if (credential.isErr()) {
      audit("failed");
      return err(credential.error);
    }
    if (integration.authMode === "github_app" && !(await stillAuthorized()))
      return accessChanged();
    const redact = (text: string) => this.deps.secrets.redactor.redact(text);
    const outcome = await callTool(
      tool.source,
      { ...toolArgs, ...files },
      {
        credential: credential.value.token,
        config: this.configOf(integration),
        sender: { name: agent.name },
      },
      {
        allowedHosts: this.allowedHosts(integration),
        redact,
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
    );
    if (outcome.type === "error") {
      audit("failed");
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
    const owned = await this.#ownUnlessActive(
      integration.id,
      outcome.value.owned.filter(
        (ref) => ref !== "" && ref.length <= INTEGRATION_FIELD_MAX_LENGTH,
      ),
      agent.id,
    );
    const result = JSON.parse(
      redact(JSON.stringify(outcome.value.result ?? null)),
    ) as unknown;
    audit("succeeded");
    return ok({ result, owned });
  }

  async #readFiles(
    agent: AgentRow,
    spec: Readonly<Record<string, number>>,
    args: Record<string, unknown>,
  ): Promise<Record<string, ToolFile[]> | string> {
    let env: ExecutionEnv | undefined;
    const read: Record<string, ToolFile[]> = {};
    for (const [name, max] of Object.entries(spec)) {
      const paths = args[name];
      if (paths === undefined) continue;
      if (
        !Array.isArray(paths) ||
        !paths.every((path): path is string => typeof path === "string")
      ) {
        return `${name} must be a list of file paths.`;
      }
      if (paths.length > max) {
        return `${name} takes at most ${String(max)} files.`;
      }
      const files: ToolFile[] = [];
      for (const path of paths) {
        if (env === undefined) {
          env = this.deps.runner.env(agent.id, AGENT_WORK_PATH);
          const unreachable = await reachMachine(env);
          if (unreachable !== undefined) return unreachable;
        }
        const file = await readToolFile(path, env);
        if (typeof file === "string") return file;
        files.push(file);
      }
      read[name] = files;
    }
    return read;
  }

  async #claimTarget(
    agent: Pick<AgentRow, "id" | "scopeId">,
    kind: string,
    objectRef: string,
    connection: string | undefined,
  ): Promise<Result<IntegrationRow, ObjectError>> {
    if (kind === GMAIL_KIND) {
      if (!GMAIL_CLAIM_REF.test(objectRef))
        return err({
          type: "INVALID_REF",
          data: { kind, example: GMAIL_REF_EXAMPLE },
        });
      const found = await this.#gmailConnection(agent, objectRef);
      if (found === undefined)
        return err({ type: "NO_INTEGRATION", data: { kind } });
      const wanted = connection?.trim().toLowerCase();
      if (
        wanted !== undefined &&
        wanted !== found.id.toLowerCase() &&
        wanted !== found.name.toLowerCase()
      )
        return err({
          type: "CONNECTION_CHOICE",
          data: {
            message: `The Gmail reference belongs to ${found.name} (${found.id}). Leave connection out or pass that connection.`,
          },
        });
      return ok(found);
    }
    if (this.kind(kind) === undefined || kind === OAUTH_KIND)
      return err({ type: "NO_INTEGRATION", data: { kind } });
    const chosen = await this.chooseConnection(
      agent,
      kind,
      "object",
      connection,
    );
    if (chosen.isErr())
      return err({
        type: "CONNECTION_CHOICE",
        data: { message: chosen.error },
      });
    const invalid = this.#invalidRef(kind, objectRef);
    return invalid === undefined ? ok(chosen.value) : err(invalid);
  }

  async #gmailConnection(
    agent: Pick<AgentRow, "id" | "scopeId">,
    objectRef: string,
  ): Promise<IntegrationRow | undefined> {
    const id = GMAIL_REF.exec(objectRef)?.[1];
    if (id === undefined) return undefined;
    const connections = await this.eligibleConnections(
      agent,
      OAUTH_KIND,
      "object",
    );
    const found = connections.find((row) => row.id === id);
    if (found === undefined) return undefined;
    const [google] = await this.deps.database
      .select({ id: oauthAccountTable.integrationId })
      .from(oauthAccountTable)
      .innerJoin(oauthAppTable, eq(oauthAppTable.id, oauthAccountTable.appId))
      .where(
        and(
          eq(oauthAppTable.provider, "google"),
          eq(oauthAccountTable.integrationId, found.id),
        ),
      )
      .limit(1);
    return google === undefined ? undefined : found;
  }

  async ownGmailThread(
    integrationId: string,
    objectRef: string,
    agentId: string,
  ): Promise<boolean> {
    const owned = await this.#ownUnlessActive(
      integrationId,
      [objectRef],
      agentId,
    );
    return owned.includes(objectRef);
  }

  async claim(
    agent: AgentRow,
    kind: string,
    objectRef: string,
    connection?: string,
  ): Promise<Result<OwnedObject, ObjectError>> {
    const target = await this.#claimTarget(agent, kind, objectRef, connection);
    if (target.isErr()) return err(target.error);
    const integration = target.value;
    const owner = await this.#ownerOf(integration.id, objectRef);
    if (
      owner !== undefined &&
      owner.id !== agent.id &&
      owner.archivedAt === null
    ) {
      return err({
        type: "OWNED_BY_OTHER",
        data: { name: owner.name, address: owner.address },
      });
    }
    const ownedAt = await this.#own(integration.id, [objectRef], agent.id);
    return ok({ kind, connection: integration.name, objectRef, ownedAt });
  }

  async handOver(
    caller: AgentRow,
    kind: string,
    objectRef: string,
    target: AgentRow,
    connection?: string,
  ): Promise<Result<OwnedObject, ObjectError>> {
    const found = await this.#claimTarget(caller, kind, objectRef, connection);
    if (found.isErr()) return err(found.error);
    const integration = found.value;
    const owner = await this.#ownerOf(integration.id, objectRef);
    if (owner === undefined) return err({ type: "NOT_OWNED" });
    if (owner.id !== caller.id && !managesLocal(caller, owner.scopeId)) {
      return err({
        type: "NOT_ALLOWED",
        data: { owner: `${owner.name} (#${owner.address})` },
      });
    }
    if (target.archivedAt !== null) return err({ type: "AGENT_ARCHIVED" });
    if (target.scopeId !== owner.scopeId) return err({ type: "OTHER_SCOPE" });
    const reached = await this.eligibleConnections(
      target,
      integration.kind,
      "object",
    );
    if (!reached.some((row) => row.id === integration.id)) {
      return err({ type: "OTHER_INTEGRATION" });
    }
    const ownedAt = await this.#own(integration.id, [objectRef], target.id);
    return ok({ kind, connection: integration.name, objectRef, ownedAt });
  }

  #invalidRef(kind: string, objectRef: string): ObjectError | undefined {
    const format = this.kind(kind)?.objectRef;
    if (format === undefined || format.pattern.test(objectRef))
      return undefined;
    return { type: "INVALID_REF", data: { kind, example: format.example } };
  }

  async ownedBy(agent: Pick<AgentRow, "id">): Promise<OwnedObject[]> {
    const rows = await this.deps.database
      .select({
        kind: integrationTable.kind,
        connection: integrationTable.name,
        objectRef: integrationObjectTable.objectRef,
        ownedAt: integrationObjectTable.ownedAt,
      })
      .from(integrationObjectTable)
      .innerJoin(
        integrationTable,
        eq(integrationTable.id, integrationObjectTable.integrationId),
      )
      .where(eq(integrationObjectTable.agentId, agent.id))
      .orderBy(desc(integrationObjectTable.ownedAt))
      .limit(OWNED_OBJECTS_LIMIT);
    return rows.map((row) => ({
      ...row,
      kind:
        row.kind === OAUTH_KIND && GMAIL_REF.test(row.objectRef)
          ? GMAIL_KIND
          : row.kind,
    }));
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

  async route(
    integration: Pick<
      IntegrationRow,
      | "id"
      | "kind"
      | "scopeId"
      | "agentId"
      | "fallbackAgentId"
      | "allowUnknownSenders"
    >,
    events: InboundEvent[],
    options: { ownersForAnySender?: boolean; ignorePeople?: boolean } = {},
  ): Promise<RoutedEvent[]> {
    if (events.length === 0) return [];
    const userIds = unique(events.map((event) => event.externalUser.id));
    const refs = unique(events.flatMap(ownerChain));
    const [identities, owners] = await Promise.all([
      this.deps.database
        .select({
          externalUserId: externalIdentityTable.externalUserId,
          userId: userTable.id,
          name: userTable.name,
        })
        .from(externalIdentityTable)
        .innerJoin(userTable, eq(userTable.id, externalIdentityTable.userId))
        .where(
          and(
            eq(externalIdentityTable.kind, integration.kind),
            inArray(externalIdentityTable.externalUserId, userIds),
          ),
        ),
      this.deps.database
        .select({
          objectRef: integrationObjectTable.objectRef,
          agentId: integrationObjectTable.agentId,
        })
        .from(integrationObjectTable)
        .where(
          and(
            eq(integrationObjectTable.integrationId, integration.id),
            inArray(integrationObjectTable.objectRef, refs),
          ),
        ),
    ]);
    const agents = new Map(
      (await this.deps.database.select().from(agentTable)).map((agent) => [
        agent.id,
        agent,
      ]),
    );
    return events.map((event) => {
      const identity =
        options.ignorePeople === true
          ? undefined
          : identities.find(
              (row) => row.externalUserId === event.externalUser.id,
            );
      const route = routeEvent({
        integration,
        known: identity !== undefined,
        mention: event.mention === true,
        ownedOnly: event.ownedOnly === true,
        ...(options.ownersForAnySender === true
          ? { ownersForAnySender: true }
          : {}),
        ownerId: nearestOwner(ownerChain(event), owners),
        agents,
      });
      return {
        event,
        route,
        agent: route.type === "agent" ? agents.get(route.agentId) : undefined,
        human:
          identity === undefined
            ? undefined
            : { userId: identity.userId, name: identity.name },
      };
    });
  }

  async configHistory(
    integrationId: string,
    beforeId?: string,
  ): Promise<IntegrationConfigHistoryPage> {
    const boundary = this.deps.database
      .select({
        changedAt: integrationConfigChangeTable.changedAt,
        id: integrationConfigChangeTable.id,
      })
      .from(integrationConfigChangeTable)
      .where(
        and(
          eq(integrationConfigChangeTable.integrationId, integrationId),
          beforeId === undefined
            ? undefined
            : eq(integrationConfigChangeTable.id, beforeId),
        ),
      );
    const rows = await this.deps.database
      .select({ change: integrationConfigChangeTable, agentId: agentTable.id })
      .from(integrationConfigChangeTable)
      .leftJoin(
        agentTable,
        and(
          sql`${integrationConfigChangeTable.actor}->>'type' = 'agent'`,
          sql`${agentTable.id}::text = ${integrationConfigChangeTable.actor}->>'id'`,
        ),
      )
      .where(
        and(
          eq(integrationConfigChangeTable.integrationId, integrationId),
          beforeId === undefined
            ? undefined
            : sql`(${integrationConfigChangeTable.changedAt}, ${integrationConfigChangeTable.id}) < (${boundary})`,
        ),
      )
      .orderBy(
        desc(integrationConfigChangeTable.changedAt),
        desc(integrationConfigChangeTable.id),
      )
      .limit(CONFIG_HISTORY_PAGE_SIZE + 1);
    const changes = rows
      .slice(0, CONFIG_HISTORY_PAGE_SIZE)
      .map(({ change, agentId }) => ({
        id: change.id,
        changedAt: change.changedAt,
        actor: {
          type: change.actor.type,
          id: change.actor.id,
          name: change.actor.name,
          linkable: agentId !== null,
        },
        field: change.field,
        label: change.label,
        columns: change.columns,
        before: change.before,
        after: change.after,
      }));
    return {
      changes,
      nextBeforeId:
        rows.length > CONFIG_HISTORY_PAGE_SIZE
          ? (changes.at(-1)?.id ?? null)
          : null,
    };
  }

  async list(origin: string): Promise<IntegrationDto[]> {
    const rows = await this.deps.database
      .select({
        integration: {
          id: integrationTable.id,
          name: integrationTable.name,
          kind: integrationTable.kind,
          scopeId: integrationTable.scopeId,
          fallbackAgentId: integrationTable.fallbackAgentId,
          authMode: integrationTable.authMode,
          config: integrationTable.config,
          createdAt: integrationTable.createdAt,
          allowUnknownSenders: integrationTable.allowUnknownSenders,
          signingSecretIgnoredAt: integrationTable.signingSecretIgnoredAt,
          signingSecretRecordedAt: integrationTable.signingSecretRecordedAt,
          credentialSet: sql<boolean>`${integrationTable.credentialCiphertext} is not null`,
          signingSet: sql<boolean>`${integrationTable.signingCiphertext} is not null`,
        },
        commandGrants: sql<
          IntegrationCommandGrant[]
        >`coalesce((select jsonb_agg(jsonb_build_object('scopeId', ${integrationCommandGrantTable.scopeId}) order by ${integrationCommandGrantTable.scopeId}) from ${integrationCommandGrantTable} where ${integrationCommandGrantTable.integrationId} = ${integrationTable.id}), '[]'::jsonb)`,
        hasConfigChanges: sql<boolean>`${exists(
          this.deps.database
            .select({ id: integrationConfigChangeTable.id })
            .from(integrationConfigChangeTable)
            .where(
              eq(
                integrationConfigChangeTable.integrationId,
                integrationTable.id,
              ),
            ),
        )}`,
        agent: {
          id: agentTable.id,
          name: agentTable.name,
        },
      })
      .from(integrationTable)
      .leftJoin(agentTable, eq(agentTable.id, integrationTable.agentId))
      .orderBy(asc(integrationTable.kind), asc(integrationTable.createdAt));
    const triggers = await this.deps.triggers.forIntegrations(
      rows.map((row) => row.integration.id),
    );
    const accounts = rows.some((row) => row.integration.kind === OAUTH_KIND)
      ? await this.deps.oauth.accounts()
      : new Map<string, OAuthAccountDto>();
    const fallbackIds = unique(
      rows.flatMap((row) =>
        row.integration.fallbackAgentId === null
          ? []
          : [row.integration.fallbackAgentId],
      ),
    );
    const fallbacks = new Map(
      (fallbackIds.length === 0
        ? []
        : await this.deps.database
            .select({
              id: agentTable.id,
              name: agentTable.name,
              archivedAt: agentTable.archivedAt,
            })
            .from(agentTable)
            .where(inArray(agentTable.id, fallbackIds))
      ).map((row) => [
        row.id,
        { id: row.id, name: row.name, archived: row.archivedAt !== null },
      ]),
    );
    return rows.map((row) => {
      const { integration, agent, hasConfigChanges } = row;
      const kind = this.kind(integration.kind);
      const config = storedConfig(kind, integration.config);
      return {
        id: integration.id,
        scopeId: integration.scopeId,
        kind: integration.kind,
        kindName: kind?.name ?? integration.kind,
        agent,
        name: integration.name,
        authMode: integration.authMode,
        commandGrants: row.commandGrants,
        fallbackAgent:
          integration.fallbackAgentId === null
            ? null
            : (fallbacks.get(integration.fallbackAgentId) ?? null),
        credential: { valueSet: integration.credentialSet },
        credentialDescription: kind?.credential.description ?? "",
        signingSecret: kind?.signingSecret
          ? {
              valueSet: integration.signingSet,
              recorded: integration.signingSecretRecordedAt !== null,
            }
          : null,
        signingSecretDescription: kind?.signingSecret?.description ?? null,
        signingSecretIgnoredAt: integration.signingSecretIgnoredAt,
        allowUnknownSenders: integration.allowUnknownSenders,
        configFields: (kind?.config?.fields ?? []).map((field) => ({
          name: field.name,
          label: field.label,
          description: field.description,
          columns: field.columns,
          maxRows: field.maxRows,
          rows: config[field.name] ?? [],
        })),
        configRevision: configRevision(config),
        hasConfigChanges,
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
        account: accounts.get(integration.id) ?? null,
        createdAt: integration.createdAt,
      };
    });
  }

  async #ownerOf(
    integrationId: string,
    objectRef: string,
  ): Promise<AgentRow | undefined> {
    const [row] = await this.deps.database
      .select({ agent: agentTable })
      .from(integrationObjectTable)
      .innerJoin(agentTable, eq(agentTable.id, integrationObjectTable.agentId))
      .where(
        and(
          eq(integrationObjectTable.integrationId, integrationId),
          eq(integrationObjectTable.objectRef, objectRef),
        ),
      );
    return row?.agent;
  }

  async #own(
    integrationId: string,
    refs: string[],
    agentId: string,
  ): Promise<Date> {
    const now = new Date();
    if (refs.length === 0) return now;
    await this.deps.database
      .insert(integrationObjectTable)
      .values(
        refs.map((objectRef) => ({
          integrationId,
          objectRef,
          agentId,
          ownedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [
          integrationObjectTable.integrationId,
          integrationObjectTable.objectRef,
        ],
        set: { agentId, ownedAt: now },
      });
    return now;
  }

  async #ownUnlessActive(
    integrationId: string,
    refs: string[],
    agentId: string,
  ): Promise<string[]> {
    if (refs.length === 0) return [];
    const now = new Date();
    const activeOwner = this.deps.database
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(
        and(
          eq(agentTable.id, integrationObjectTable.agentId),
          isNull(agentTable.archivedAt),
        ),
      );
    const rows = await this.deps.database
      .insert(integrationObjectTable)
      .values(
        refs.map((objectRef) => ({
          integrationId,
          objectRef,
          agentId,
          ownedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [
          integrationObjectTable.integrationId,
          integrationObjectTable.objectRef,
        ],
        set: { agentId, ownedAt: now },
        setWhere: sql`${eq(integrationObjectTable.agentId, agentId)} or ${notExists(activeOwner)}`,
      })
      .returning({ objectRef: integrationObjectTable.objectRef });
    const owned = new Set(rows.map((row) => row.objectRef));
    return refs.filter((ref) => owned.has(ref));
  }

  async #resolveConfig(
    kind: IntegrationKind,
    integration: Pick<
      TriggerIntegration,
      "id" | "kind" | "authMode" | "credentialCiphertext"
    >,
    input: ConfigInput,
    existing: StoredConfig,
  ): Promise<Result<StoredConfig, IntegrationError>> {
    const invalid = (problem: ConfigProblem) =>
      err({ type: "CONFIG_INVALID" as const, data: problem });
    const rows = parseConfigInput(kind, input);
    if (rows.isErr()) return invalid(rows.error);
    const config: StoredConfig = Object.fromEntries(
      (kind.config?.fields ?? []).map((field) => [
        field.name,
        rows.value[field.name] === undefined
          ? (existing[field.name] ?? [])
          : [],
      ]),
    );
    const toResolve = Object.fromEntries(
      Object.entries(rows.value).filter(([, list]) => list.length > 0),
    );
    const counts = Object.fromEntries(
      Object.entries(toResolve).map(([name, list]) => [name, list.length]),
    );
    const merged = { ...configValues(existing), ...rows.value };
    const host = settingHost(kind, merged);
    if (host.isErr()) return invalid(host.error);
    if (kind.hostSetting !== undefined && host.value === undefined)
      return invalid({
        message: `Add an entry to ${kind.config?.fields.find((field) => field.name === kind.hostSetting?.field)?.label ?? kind.hostSetting.field} with its URL.`,
        field: kind.hostSetting.field,
      });
    if (kind.config === undefined || Object.keys(counts).length === 0) {
      return ok(config);
    }
    const credential = await this.credential(integration);
    if (credential.isErr()) return invalid({ message: credential.error });
    const redact = (text: string) => this.deps.secrets.redactor.redact(text);
    const outcome = await callConfig(
      kind.config.source,
      toResolve,
      credential.value.token,
      {
        allowedHosts: connectionHosts(kind, merged),
        redact,
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
      (value) => parseResolvedConfig(kind, counts, value),
    );
    if (outcome.type === "error") {
      return invalid({
        message: redact(outcome.message.replace(/^Error: /, "")),
      });
    }
    if (outcome.value.type === "rejected") {
      const { message, ...where } = outcome.value.problem;
      return invalid({ message: redact(message), ...where });
    }
    return ok({ ...config, ...outcome.value.config });
  }

  allowedHosts(integration: Pick<IntegrationRow, "kind" | "config">): string[] {
    const kind = this.kind(integration.kind);
    return kind === undefined
      ? []
      : connectionHosts(kind, this.configOf(integration));
  }

  configOf(integration: Pick<IntegrationRow, "kind" | "config">): ConfigRows {
    return configValues(
      storedConfig(this.kind(integration.kind), integration.config),
    );
  }

  #invalidConnection(
    kind: IntegrationKind,
    authMode: AuthMode,
    changes: IntegrationChanges,
    ownerScopeId: string,
  ): IntegrationError | undefined {
    const invalid = (message: string): IntegrationError => ({
      type: "CONFIG_INVALID",
      data: { message },
    });
    if ((authMode === "oauth_account") !== (kind.kind === OAUTH_KIND))
      return invalid("This authentication mode is not supported here.");
    if (
      kind.kind === OAUTH_KIND &&
      (changes.credentialValue !== undefined ||
        changes.signingSecretValue !== undefined ||
        changes.config !== undefined)
    )
      return invalid("Reconnect the account to change its credential.");
    if (authMode === "github_app" && kind.credential.minted !== "github_app")
      return invalid(
        "GitHub App authentication is not supported by this service.",
      );
    if (
      changes.credentialValue != null &&
      (authMode === "github_app"
        ? !validateGithubAppCredential(changes.credentialValue)
        : !/^[^\s{}]+$/.test(changes.credentialValue))
    )
      return invalid(
        "Enter a valid credential for the selected authentication mode.",
      );
    if (changes.signingSecretValue && !kind.signingSecret)
      return invalid("This service does not use a webhook signing secret.");
    if (changes.commandGrants?.length && !COMMAND_KINDS.has(kind.kind))
      return invalid("Command access is not supported by this service.");
    if (changes.commandGrants?.some(({ scopeId }) => scopeId !== ownerScopeId))
      return invalid(
        "Command access can only be granted to the connection's scope.",
      );
    return undefined;
  }

  #seal(
    id: string,
    purpose: "credential" | "signing",
    value: string | null | undefined,
  ): string | null {
    return value == null
      ? null
      : this.deps.secretCipher.encrypt(value, `${id}:${purpose}`);
  }

  async #setCommandGrants(
    tx: Transaction,
    integrationId: string,
    grants: IntegrationCommandGrant[],
  ) {
    await tx
      .delete(integrationCommandGrantTable)
      .where(eq(integrationCommandGrantTable.integrationId, integrationId));
    if (grants.length > 0)
      await tx
        .insert(integrationCommandGrantTable)
        .values(grants.map((grant) => ({ integrationId, ...grant })));
  }

  #auditAccess(
    integrationId: string,
    actorId: string | undefined,
    sourceScopeId: string,
    commandGrants: IntegrationCommandGrant[],
  ) {
    this.deps.logger.info(
      {
        integrationId,
        actorId,
        sourceScopeId,
        commandGrants,
        changedAt: new Date(),
      },
      "Updated integration access",
    );
  }

  async #reconfigure(scopeId: string, agentId: string | null): Promise<void> {
    const agents = await this.deps.database
      .select()
      .from(agentTable)
      .where(
        and(
          agentId === null
            ? eq(agentTable.scopeId, scopeId)
            : eq(agentTable.id, agentId),
          isNull(agentTable.archivedAt),
        ),
      );
    for (const agent of agents) {
      await this.deps.desks.applySettings(agent);
    }
  }
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function markedConfig(kind: IntegrationKind, value: unknown): StoredConfig {
  const config = storedConfig(kind, value);
  return Object.fromEntries(
    (kind.config?.fields ?? [])
      .filter((field) => field.managerEditable === true)
      .map((field) => [field.name, config[field.name] ?? []]),
  );
}

function configChanges(
  integrationId: string,
  kind: IntegrationKind,
  before: StoredConfig,
  after: StoredConfig,
  actor: ConfigActor | undefined,
): (typeof integrationConfigChangeTable.$inferInsert)[] {
  if (actor === undefined) return [];
  return (kind.config?.fields ?? []).flatMap((field) => {
    const oldRows = before[field.name] ?? [];
    const newRows = after[field.name] ?? [];
    return isDeepStrictEqual(oldRows, newRows)
      ? []
      : [
          {
            integrationId,
            actor,
            field: field.name,
            label: field.label,
            columns: field.columns.map((column) => column.name),
            before: oldRows,
            after: newRows,
          },
        ];
  });
}

function configRevision(config: StoredConfig): string {
  return createHash("sha256").update(JSON.stringify(config)).digest("hex");
}
