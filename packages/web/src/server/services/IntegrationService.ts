import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import type { Context } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import {
  and,
  asc,
  count,
  exists,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  GrantHistoryDto,
  GrantLevel,
  AgentOrScopeRecipient,
  GrantRecipientRef,
} from "@/definitions/grant.defn";
import type {
  ConfigInput,
  ConfigProblem,
  ExternalIdentityDto,
  ExternalIdentityInput,
  ExternalIdentityRef,
  IntegrationConfigHistoryPage,
  IntegrationDto,
  IntegrationGrantDto,
  IntegrationObjectsInput,
  IntegrationObjectsPage,
} from "@/definitions/integration.defn";
import {
  COMMAND_KINDS,
  INTEGRATION_FIELD_MAX_LENGTH,
  OBJECT_OWNERS_PAGE_SIZE,
} from "@/definitions/integration.defn";
import { REJECTED_REASONS } from "@/definitions/integrationEvent.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import { senderLabel } from "@/lib/senderLabel";
import {
  agentLabel,
  agentToken,
  scopesById,
} from "@/server/agents/agentIdentity";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { userTable } from "@/server/database/auth.schema";
import {
  type Transaction,
  violatedConstraint,
} from "@/server/database/database";
import {
  externalIdentityMissTable,
  externalIdentityTable,
  integrationConfigChangeTable,
  integrationGrantTable,
  integrationObjectTable,
  INTEGRATION_NAME_INDEX,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
import {
  triggerRunTable,
  triggerTable,
} from "@/server/database/trigger.schema";
import {
  type ConfigRows,
  configValues,
  connectionHosts,
  parseConfigInput,
  parseResolvedConfig,
  selfHostedHost,
  settingHost,
  settingOrigin,
  type StoredConfig,
  storedConfig,
} from "@/server/integrations/config";
import {
  readGithubAppAccount,
  validateGithubAppCredential,
} from "@/server/integrations/githubApp";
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
  canonicalExternalUserId,
  OAUTH_KIND,
} from "@/server/integrations/oauthKind";
import {
  chainOwners,
  ownerChain,
  ownerSkipped,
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
  callAccount,
  callConfig,
  callLookup,
  callTool,
  type HandlerOptions,
} from "@/server/triggers/handlerSandbox";
import { publicFetch } from "@/server/triggers/hosts";

import {
  chooseConnection,
  type ConnectionMode,
  freeConnectionName,
  matchesConnection,
} from "./connectionChoice";
import {
  grantHistory,
  lockGrantRecipient,
  logGrant,
  mayGrant,
  recipientRef,
  removeIntegrationGrants,
} from "./grants";
import { administers, hasAdministration, managesLocal } from "./scopeAuthority";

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
  | "ciDelivery"
>;

export type IntegrationRow = typeof integrationTable.$inferSelect;

export type IntegrationInput = {
  kind: string;
  name?: string | undefined;
  authMode?: AuthMode | undefined;
  credentialValue?: string | null | undefined;
  signingSecretValue?: string | null | undefined;
  config?: ConfigInput | undefined;
};

export type IntegrationError =
  | { type: "INTEGRATION_NOT_FOUND" }
  | { type: "UNKNOWN_KIND" }
  | { type: "NAME_TAKEN" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "CONFIG_INVALID"; data: ConfigProblem }
  | { type: "INTEGRATION_CHANGED" }
  | { type: "SETTINGS_FORBIDDEN" }
  | { type: "AGENT_ARCHIVED" }
  | { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } }
  | { type: "HANDLER_FAILED" }
  | { type: "NOT_ADMINISTRATOR" };

export type IntegrationGrantError =
  | { type: "INTEGRATION_NOT_FOUND" }
  | { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } }
  | { type: "GRANT_FORBIDDEN" }
  | { type: "RECIPIENT_NOT_FOUND" }
  | { type: "GRANT_NOT_FOUND" }
  | { type: "COMMAND_UNSUPPORTED" };

export type ConnectionPrincipal = { kind: "agent" | "scope"; id: string };

export type UsableConnection = IntegrationRow & {
  level: GrantLevel;
  via: ("agent" | "scope")[];
};

export type SettingsError =
  | IntegrationError
  | { type: "CONNECTION_CHOICE"; data: { message: string } };

const FIXED_URL_INVALID =
  "The stored service URL is not valid. Create a new connection.";

type ConfigActor = typeof integrationConfigChangeTable.$inferInsert.actor;
type Person = Pick<ConfigActor, "id" | "name">;

type IntegrationChanges = {
  name?: string | undefined;
  authMode?: AuthMode | undefined;
  credentialValue?: string | null | undefined;
  signingSecretValue?: string | null | undefined;
  config?: ConfigInput | undefined;
};

export type IdentityError =
  | { type: "UNKNOWN_KIND" }
  | { type: "IDENTITY_EXISTS" }
  | { type: "IDENTITY_NOT_FOUND" };

export type ObjectError =
  | { type: "NO_INTEGRATION"; data: { kind: string } }
  | { type: "CONNECTION_CHOICE"; data: { message: string } }
  | { type: "OWNED_BY_OTHER"; data: { token: string } }
  | { type: "NOT_OWNED" }
  | { type: "NOT_ALLOWED"; data: { owner: string } }
  | { type: "AGENT_ARCHIVED" }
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

export type EmailLookup =
  | { type: "linked"; name: string }
  | { type: "no email" | "no match" }
  | { type: "failed"; error: string };

type FoundLookup = EmailLookup & { userId?: string; existing?: true };

export type RoutedEvent = {
  event: InboundEvent;
  route: Route;
  agent: AgentRow | undefined;
  human: { userId: string; name: string } | undefined;
  lookup?: EmailLookup | undefined;
  link?: string | undefined;
};

type RouteIntegration = Pick<
  IntegrationRow,
  | "id"
  | "kind"
  | "config"
  | "eventAgentId"
  | "allowUnknownSenders"
  | "authMode"
  | "credentialCiphertext"
>;

const EMAIL_MISS_TTL_MS = 24 * 60 * 60_000;
const EMAIL_LOOKUPS_MAX = 10;
const ACCOUNT_READ_WAIT_MS = 5_000;

function accountName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.trim().slice(0, INTEGRATION_FIELD_MAX_LENGTH) || null;
}

export class IntegrationService {
  fetch: HandlerOptions["fetch"] = undefined;
  readonly #lookupsInFlight = new Map<string, Promise<FoundLookup>>();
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
    const id = randomUUID();
    const authMode = input.authMode ?? "token";
    const invalid = this.#invalidConnection(kind, authMode, input);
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
          kind: kind.kind,
          name: input.name?.trim() || (await this.freeName(kind.name, tx)),
          authMode,
          credentialCiphertext,
          signingCiphertext,
          config: config.value,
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
        name: `${kind.kind}-${id.slice(0, 8)}-${spec.name}`,
        allowedHosts: kind.allowedHosts,
        spec,
      });
      if (created.isErr()) {
        await this.deps.triggers.deleteForIntegration(id);
        await this.deps.database
          .delete(integrationTable)
          .where(eq(integrationTable.id, id));
        return err({ type: "HANDLER_FAILED" });
      }
    }
    await this.#readAccountOnSave(id);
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
      true,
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
    if (!administers(agent)) return err({ type: "SETTINGS_FORBIDDEN" });
    const kind = this.kind(kindName);
    if (kind === undefined) return err({ type: "UNKNOWN_KIND" });
    if (connection === undefined)
      return err({
        type: "CONNECTION_CHOICE",
        data: {
          message: `Pass connection as the ID of the ${kind.name} connection to change.`,
        },
      });
    const connections = await this.deps.database
      .select()
      .from(integrationTable)
      .where(eq(integrationTable.kind, kindName))
      .orderBy(asc(integrationTable.name), asc(integrationTable.id));
    const found = connections.find(
      (row) => row.id.toLowerCase() === connection.trim().toLowerCase(),
    );
    return found === undefined
      ? err({
          type: "CONNECTION_CHOICE",
          data: {
            message: `No ${kind.name} connection has the ID ${connection}. Pass one of: ${connections.map((row) => `${row.name} (${row.id})`).join(", ")}.`,
          },
        })
      : ok({ integration: found, kind });
  }

  #fixedHostProblem(
    kind: IntegrationKind,
    before: StoredConfig,
    changes: IntegrationChanges,
  ): ConfigProblem | undefined {
    const setting = kind.hostSetting;
    if (setting?.fixed !== true) return undefined;
    const origin = settingOrigin(kind, configValues(before));
    const submitted = changes.config?.[setting.field];
    const usesUrl =
      changes.config !== undefined ||
      (changes.credentialValue !== undefined &&
        changes.credentialValue !== null);
    if (submitted === undefined && (origin !== undefined || !usesUrl))
      return undefined;
    if (
      origin !== undefined &&
      submitted !== undefined &&
      settingOrigin(kind, { [setting.field]: submitted }) === origin
    )
      return undefined;
    return {
      message:
        origin === undefined
          ? FIXED_URL_INVALID
          : "The service URL can't be changed after the connection is created. Create a new connection for another address.",
      field: setting.field,
      ...(submitted === undefined || submitted.length === 0
        ? {}
        : { row: 0, column: setting.column }),
    };
  }

  async #updateIntegration(
    existing: IntegrationRow,
    changes: IntegrationChanges,
    actor: ConfigActor | undefined,
    byAdministrator = false,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const { id } = existing;
    const kind = this.kind(existing.kind);
    if (kind === undefined) return err({ type: "UNKNOWN_KIND" });
    const authMode = changes.authMode ?? existing.authMode;
    const invalid = this.#invalidConnection(kind, authMode, changes);
    if (invalid) return err(invalid);
    const before = storedConfig(kind, existing.config);
    const moved = this.#fixedHostProblem(kind, before, changes);
    if (moved) return err({ type: "CONFIG_INVALID", data: moved });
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
      credentialCiphertext !== null &&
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
          if (actor?.type === "agent" && byAdministrator) {
            const [administrator] = await tx
              .select({
                administrator: agentTable.administrator,
                archivedAt: agentTable.archivedAt,
              })
              .from(agentTable)
              .where(eq(agentTable.id, actor.id))
              .for("share");
            if (administrator === undefined || !administers(administrator))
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
              ...(credentialCiphertext === existing.credentialCiphertext
                ? {}
                : { connectedAccount: null, postingAccountId: null }),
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
    if (result.isOk() && changes.name !== undefined)
      await this.#reconfigure(id);
    if (
      result.isOk() &&
      credentialCiphertext !== existing.credentialCiphertext
    ) {
      await this.#readAccountOnSave(id);
      return this.get(id);
    }
    return result;
  }

  async readMissingAccounts(): Promise<void> {
    const rows = await this.deps.database
      .select()
      .from(integrationTable)
      .where(
        and(
          isNotNull(integrationTable.credentialCiphertext),
          or(
            isNull(integrationTable.connectedAccount),
            and(
              inArray(integrationTable.kind, ["github", "gitlab"]),
              eq(integrationTable.authMode, "token"),
              isNull(integrationTable.postingAccountId),
            ),
          ),
        ),
      );
    for (const row of rows) await this.#readAccount(row);
  }

  async #readAccountOnSave(id: string): Promise<void> {
    const row = await this.get(id);
    if (row.isErr()) return;
    const waiting = new AbortController();
    await Promise.race([
      this.#readAccount(row.value),
      delay(ACCOUNT_READ_WAIT_MS, undefined, { signal: waiting.signal }).catch(
        () => undefined,
      ),
    ]);
    waiting.abort();
  }

  async #readAccount(integration: IntegrationRow): Promise<void> {
    if (integration.credentialCiphertext === null) return;
    try {
      const account = await this.#fetchAccount(integration);
      if (account.isErr()) {
        this.deps.logger.warn(
          { integrationId: integration.id, reason: account.error },
          "The account of a connection could not be read",
        );
        return;
      }
      if (account.value === null) return;
      await this.deps.database
        .update(integrationTable)
        .set(account.value)
        .where(
          and(
            eq(integrationTable.id, integration.id),
            eq(
              integrationTable.credentialCiphertext,
              integration.credentialCiphertext,
            ),
          ),
        );
    } catch (error) {
      this.deps.logger.warn(
        { integrationId: integration.id, err: error },
        "The account of a connection could not be read",
      );
    }
  }

  async #fetchAccount(
    integration: IntegrationRow,
  ): Promise<
    Result<
      { connectedAccount: string; postingAccountId: string | null } | null,
      string
    >
  > {
    const source = this.kind(integration.kind)?.accountSource;
    if (source === undefined || integration.credentialCiphertext === null)
      return ok(null);
    const redact = (text: string) => this.deps.secrets.redactor.redact(text);
    if (integration.authMode === "github_app") {
      const account = await readGithubAppAccount(
        this.deps.secretCipher.decrypt(
          integration.credentialCiphertext,
          `${integration.id}:credential`,
        ),
        this.fetch ?? publicFetch,
      );
      return account
        .map((value) => {
          const name = accountName(value);
          return name === null
            ? null
            : { connectedAccount: name, postingAccountId: null };
        })
        .mapErr(redact);
    }
    const credential = await this.credential(integration);
    if (credential.isErr()) return err(credential.error);
    const outcome = await callAccount(
      source,
      {
        credential: credential.value.token,
        config: this.configOf(integration),
      },
      {
        allowedHosts: this.allowedHosts(integration),
        redact,
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
    );
    if (outcome.type === "error") return err(redact(outcome.message));
    const result = outcome.value.result;
    const identity =
      typeof result === "object" && result !== null ? result : undefined;
    const account = accountName(
      identity && "name" in identity ? identity.name : result,
    );
    const postingAccountId =
      identity && "id" in identity ? accountName(identity.id) : null;
    return account === null
      ? err("The service returned no account name.")
      : ok({ connectedAccount: account, postingAccountId });
  }

  async setEventAgent(
    id: string,
    agentId: string | null,
    actor?: ScopeActor,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    if (actor?.kind !== "agent") {
      const allowed = await this.#requireAccountOwner(
        existing.value,
        actor?.id,
      );
      if (allowed.isErr()) return err(allowed.error);
    }
    return this.deps.database.transaction(async (tx) => {
      if (actor !== undefined && !(await hasAdministration(tx, actor)))
        return err({ type: "NOT_ADMINISTRATOR" } as const);
      if (agentId !== null) {
        const [agent] = await tx
          .select()
          .from(agentTable)
          .where(eq(agentTable.id, agentId))
          .for("share");
        if (agent === undefined)
          return err({ type: "AGENT_NOT_FOUND" } as const);
        if (agent.archivedAt !== null)
          return err({ type: "AGENT_ARCHIVED" } as const);
      }
      const [row] = await tx
        .update(integrationTable)
        .set({ eventAgentId: agentId, updatedAt: new Date() })
        .where(eq(integrationTable.id, id))
        .returning();
      return row === undefined
        ? err({ type: "INTEGRATION_NOT_FOUND" } as const)
        : ok(row);
    });
  }

  async #requireAccountOwner(
    integration: IntegrationRow,
    personId: string | undefined,
  ): Promise<
    Result<void, { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } }>
  > {
    if (integration.kind !== OAUTH_KIND) return ok(undefined);
    const owner = await this.deps.oauth.ownerOf(integration.id);
    return owner && owner.id !== personId
      ? err({ type: "NOT_ACCOUNT_OWNER", data: { owner: owner.name } })
      : ok(undefined);
  }

  async setAllowUnknownSenders(
    id: string,
    allow: boolean,
    personId?: string,
  ): Promise<Result<IntegrationRow, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return existing;
    const allowed = await this.#requireAccountOwner(existing.value, personId);
    if (allowed.isErr()) return err(allowed.error);
    const [row] = await this.deps.database
      .update(integrationTable)
      .set({ allowUnknownSenders: allow, updatedAt: new Date() })
      .where(eq(integrationTable.id, id))
      .returning();
    return row === undefined ? err({ type: "INTEGRATION_NOT_FOUND" }) : ok(row);
  }

  async identities(): Promise<ExternalIdentityDto[]> {
    const rows = await this.deps.database
      .select({
        kind: externalIdentityTable.kind,
        externalUserId: externalIdentityTable.externalUserId,
        handle: externalIdentityTable.handle,
        source: externalIdentityTable.source,
        email: externalIdentityTable.email,
        user: {
          id: userTable.id,
          name: userTable.name,
          email: userTable.email,
        },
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
        externalUserId: canonicalExternalUserId(
          input.kind,
          input.externalUserId,
        ),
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
    if (deleted.length === 0) return err({ type: "IDENTITY_NOT_FOUND" });
    await this.#forgetMisses(ref.kind, ref.externalUserId);
    return ok(undefined);
  }

  async delete(
    id: string,
    actor: ScopeActor | null = null,
  ): Promise<Result<void, IntegrationError>> {
    const existing = await this.get(id);
    if (existing.isErr()) return err(existing.error);
    const affected = await this.#grantedAgents(id);
    await this.deps.triggers.deleteForIntegration(id);
    await this.deps.database.transaction(async (tx) => {
      await removeIntegrationGrants(tx, existing.value, actor);
      await tx.delete(integrationTable).where(eq(integrationTable.id, id));
    });
    this.minter.forget(id);
    await this.#applySettings(affected);
    return ok(undefined);
  }

  async usable(
    principal: ConnectionPrincipal,
    kind?: string,
    level: GrantLevel = "native",
  ): Promise<UsableConnection[]> {
    const scopeId = await this.#principalScope(principal);
    if (scopeId === null) return [];
    const grants = await this.deps.database
      .select({
        integration: integrationTable,
        agentId: integrationGrantTable.agentId,
        level: integrationGrantTable.level,
      })
      .from(integrationGrantTable)
      .innerJoin(
        integrationTable,
        eq(integrationTable.id, integrationGrantTable.integrationId),
      )
      .where(
        and(
          kind === undefined ? undefined : eq(integrationTable.kind, kind),
          level === "command"
            ? eq(integrationGrantTable.level, "command")
            : undefined,
          grantMatch(principal, scopeId),
        ),
      )
      .orderBy(asc(integrationTable.name), asc(integrationTable.id));
    const byId = new Map<string, UsableConnection>();
    for (const grant of grants) {
      const via = grant.agentId === null ? "scope" : "agent";
      const found = byId.get(grant.integration.id);
      if (found === undefined) {
        byId.set(grant.integration.id, {
          ...grant.integration,
          level: grant.level,
          via: [via],
        });
        continue;
      }
      if (grant.level === "command") found.level = "command";
      if (!found.via.includes(via)) found.via.push(via);
    }
    return [...byId.values()];
  }

  async authorize(
    principal: ConnectionPrincipal,
    integrationId: string,
    level: GrantLevel,
  ): Promise<Result<void, { type: "NOT_GRANTED" }>> {
    const scopeId = await this.#principalScope(principal);
    if (scopeId === null) return err({ type: "NOT_GRANTED" });
    const [row] = await this.deps.database
      .select({ id: integrationGrantTable.id })
      .from(integrationGrantTable)
      .where(
        and(
          eq(integrationGrantTable.integrationId, integrationId),
          level === "command"
            ? eq(integrationGrantTable.level, "command")
            : undefined,
          grantMatch(principal, scopeId),
        ),
      )
      .limit(1);
    return row === undefined ? err({ type: "NOT_GRANTED" }) : ok(undefined);
  }

  async find(
    requested: string,
  ): Promise<Result<IntegrationRow, { type: "INTEGRATION_NOT_FOUND" }>> {
    const rows = await this.deps.database.select().from(integrationTable);
    const found = rows.find((row) => matchesConnection(row, requested));
    return found === undefined
      ? err({ type: "INTEGRATION_NOT_FOUND" })
      : ok(found);
  }

  async nativeAgentIds(integrationId: string): Promise<Set<string>> {
    return new Set(await this.#grantedAgents(integrationId));
  }

  async grant(
    integrationId: string,
    recipients: AgentOrScopeRecipient[],
    level: GrantLevel,
    actor: ScopeActor,
  ): Promise<Result<IntegrationRow, IntegrationGrantError>> {
    const before = await this.#grantedAgents(integrationId);
    const result = await this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const [integration] = await tx
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.id, integrationId))
        .for("update");
      if (integration === undefined)
        return err({ type: "INTEGRATION_NOT_FOUND" } as const);
      const owner = await this.#accountOwnerRefusal(integration, actor);
      if (owner !== undefined) return err(owner);
      if (level === "command" && !COMMAND_KINDS.has(integration.kind))
        return err({ type: "COMMAND_UNSUPPORTED" } as const);
      const refs: GrantRecipientRef[] = [];
      for (const recipient of uniqueRecipients(recipients)) {
        const ref = await recipientRef(tx, recipient);
        if (ref === undefined)
          return err({ type: "RECIPIENT_NOT_FOUND" } as const);
        refs.push(ref);
      }
      for (const ref of refs) {
        const match =
          ref.kind === "agent"
            ? eq(integrationGrantTable.agentId, ref.id)
            : eq(integrationGrantTable.scopeId, ref.id);
        const [existing] = await tx
          .select()
          .from(integrationGrantTable)
          .where(
            and(eq(integrationGrantTable.integrationId, integrationId), match),
          )
          .for("update");
        if (existing?.level === level) continue;
        if (existing === undefined)
          await tx.insert(integrationGrantTable).values({
            integrationId,
            ...(ref.kind === "agent"
              ? { agentId: ref.id }
              : { scopeId: ref.id }),
            level,
            grantedBy: actor,
          });
        else
          await tx
            .update(integrationGrantTable)
            .set({ level, grantedBy: actor, grantedAt: new Date() })
            .where(eq(integrationGrantTable.id, existing.id));
        await logGrant(tx, {
          resourceKind: "integration",
          resourceId: integrationId,
          resourceName: integration.name,
          recipient: ref,
          change: existing === undefined ? "granted" : "level_changed",
          level,
          actor,
        });
      }
      return ok(undefined);
    });
    if (result.isErr()) return err(result.error);
    await this.#applySettings([
      ...before,
      ...(await this.#grantedAgents(integrationId)),
    ]);
    return this.#found(integrationId);
  }

  async setLevel(
    integrationId: string,
    grantId: string,
    level: GrantLevel,
    actor: ScopeActor,
  ): Promise<Result<IntegrationRow, IntegrationGrantError>> {
    const before = await this.#grantedAgents(integrationId);
    const result = await this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const [integration] = await tx
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.id, integrationId))
        .for("update");
      if (integration === undefined)
        return err({ type: "INTEGRATION_NOT_FOUND" } as const);
      const owner = await this.#accountOwnerRefusal(integration, actor);
      if (owner !== undefined) return err(owner);
      if (level === "command" && !COMMAND_KINDS.has(integration.kind))
        return err({ type: "COMMAND_UNSUPPORTED" } as const);
      const byId = and(
        eq(integrationGrantTable.id, grantId),
        eq(integrationGrantTable.integrationId, integrationId),
      );
      const [peek] = await tx
        .select({
          agentId: integrationGrantTable.agentId,
          scopeId: integrationGrantTable.scopeId,
        })
        .from(integrationGrantTable)
        .where(byId);
      const ref = await lockGrantRecipient(tx, peek);
      const [grant] = await tx
        .select()
        .from(integrationGrantTable)
        .where(byId)
        .for("update");
      if (grant === undefined) return err({ type: "GRANT_NOT_FOUND" } as const);
      if (grant.level === level) return ok(undefined);
      await tx
        .update(integrationGrantTable)
        .set({ level, grantedBy: actor, grantedAt: new Date() })
        .where(eq(integrationGrantTable.id, grant.id));
      if (ref !== undefined)
        await logGrant(tx, {
          resourceKind: "integration",
          resourceId: integrationId,
          resourceName: integration.name,
          recipient: ref,
          change: "level_changed",
          level,
          actor,
        });
      return ok(undefined);
    });
    if (result.isErr()) return err(result.error);
    await this.#applySettings(before);
    return this.#found(integrationId);
  }

  async revoke(
    integrationId: string,
    target: { grantId: string } | AgentOrScopeRecipient,
    actor: ScopeActor,
  ): Promise<Result<IntegrationRow, IntegrationGrantError>> {
    const before = await this.#grantedAgents(integrationId);
    const result = await this.deps.database.transaction(async (tx) => {
      if (!(await mayGrant(tx, actor)))
        return err({ type: "GRANT_FORBIDDEN" } as const);
      const [integration] = await tx
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.id, integrationId))
        .for("update");
      if (integration === undefined)
        return err({ type: "INTEGRATION_NOT_FOUND" } as const);
      const owner = await this.#accountOwnerRefusal(integration, actor);
      if (owner !== undefined) return err(owner);
      const match =
        "grantId" in target
          ? eq(integrationGrantTable.id, target.grantId)
          : target.kind === "agent"
            ? eq(integrationGrantTable.agentId, target.id)
            : eq(integrationGrantTable.scopeId, target.id);
      const where = and(
        eq(integrationGrantTable.integrationId, integrationId),
        match,
      );
      const [peek] = await tx
        .select({
          agentId: integrationGrantTable.agentId,
          scopeId: integrationGrantTable.scopeId,
        })
        .from(integrationGrantTable)
        .where(where);
      const ref = await lockGrantRecipient(tx, peek);
      const [removed] = await tx
        .delete(integrationGrantTable)
        .where(where)
        .returning();
      if (removed === undefined)
        return err({ type: "GRANT_NOT_FOUND" } as const);
      if (ref !== undefined)
        await logGrant(tx, {
          resourceKind: "integration",
          resourceId: integrationId,
          resourceName: integration.name,
          recipient: ref,
          change: "revoked",
          level: removed.level,
          actor,
        });
      return ok(undefined);
    });
    if (result.isErr()) return err(result.error);
    await this.#applySettings(before);
    return this.#found(integrationId);
  }

  async history(integrationId: string, page = 0): Promise<GrantHistoryDto> {
    return grantHistory(this.deps.database, "integration", integrationId, page);
  }

  async #found(
    id: string,
  ): Promise<Result<IntegrationRow, { type: "INTEGRATION_NOT_FOUND" }>> {
    const row = await this.get(id);
    return row.isErr() ? err({ type: "INTEGRATION_NOT_FOUND" }) : ok(row.value);
  }

  async #accountOwnerRefusal(
    integration: IntegrationRow,
    actor: ScopeActor,
  ): Promise<
    { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } } | undefined
  > {
    if (integration.kind !== OAUTH_KIND || actor.kind !== "person")
      return undefined;
    const owner = await this.deps.oauth.ownerOf(integration.id);
    return owner === undefined || owner.id === actor.id
      ? undefined
      : { type: "NOT_ACCOUNT_OWNER", data: { owner: owner.name } };
  }

  async #principalScope(
    principal: ConnectionPrincipal,
  ): Promise<string | null> {
    if (principal.kind === "scope") return principal.id;
    const [agent] = await this.deps.database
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

  async #grantedAgents(integrationId: string): Promise<string[]> {
    const rows = await this.deps.database
      .selectDistinct({ id: agentTable.id })
      .from(agentTable)
      .innerJoin(
        integrationGrantTable,
        or(
          eq(integrationGrantTable.agentId, agentTable.id),
          eq(integrationGrantTable.scopeId, agentTable.scopeId),
        ),
      )
      .where(
        and(
          eq(integrationGrantTable.integrationId, integrationId),
          isNull(agentTable.archivedAt),
        ),
      );
    return rows.map((row) => row.id);
  }

  async eligibleConnections(
    agent: Pick<AgentRow, "id">,
    kind: string | undefined,
    mode: ConnectionMode,
  ): Promise<IntegrationRow[]> {
    const usable = await this.usable(
      { kind: "agent", id: agent.id },
      kind,
      mode === "command" ? "command" : "native",
    );
    return usable.map(({ level: _level, via: _via, ...row }) => row);
  }

  async chooseConnection(
    agent: Pick<AgentRow, "id">,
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

  async kindsFor(agent: Pick<AgentRow, "id">): Promise<string[]> {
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

  freeName(base: string, tx?: Transaction) {
    return freeConnectionName(tx ?? this.deps.database, base);
  }

  async credential(
    integration: Pick<
      TriggerIntegration,
      "id" | "kind" | "authMode" | "credentialCiphertext" | "config"
    >,
  ): Promise<Result<IntegrationCredential, string>> {
    const kind = this.kind(integration.kind);
    if (
      kind?.hostSetting?.fixed === true &&
      settingOrigin(kind, this.configOf(integration)) === undefined
    )
      return err(FIXED_URL_INVALID);
    return this.#issueCredential(integration);
  }

  async #issueCredential(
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
    context?: Context,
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
    const files = await this.#readFiles(
      agent,
      tool.files ?? {},
      toolArgs,
      context,
    );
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
        sender: await this.#sender(agent),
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
    await this.deps.ciDelivery.watch(integration, owned);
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
    context?: Context,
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
          const unreachable = await reachMachine(env, undefined, context);
          if (unreachable !== undefined) return unreachable;
        }
        const file = await readToolFile(path, env, undefined, context);
        if (typeof file === "string") return file;
        files.push(file);
      }
      read[name] = files;
    }
    return read;
  }

  async #claimTarget(
    agent: Pick<AgentRow, "id">,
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
      if (connection !== undefined && !matchesConnection(found, connection))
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
    agent: Pick<AgentRow, "id">,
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
      !ownerSkipped(owner, await this.nativeAgentIds(integration.id))
    ) {
      return err({
        type: "OWNED_BY_OTHER",
        data: await this.#ownerData(owner),
      });
    }
    const ownedAt = await this.#own(integration.id, [objectRef], agent.id);
    await this.deps.ciDelivery.watch(integration, [objectRef]);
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
        data: { owner: (await this.#ownerData(owner)).token },
      });
    }
    if (target.archivedAt !== null) return err({ type: "AGENT_ARCHIVED" });
    const reached = await this.eligibleConnections(
      target,
      integration.kind,
      "object",
    );
    if (!reached.some((row) => row.id === integration.id)) {
      return err({ type: "OTHER_INTEGRATION" });
    }
    const ownedAt = await this.#own(integration.id, [objectRef], target.id);
    await this.deps.ciDelivery.watch(integration, [objectRef]);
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

  async objects(
    integration: Pick<IntegrationRow, "id">,
    input: Omit<IntegrationObjectsInput, "integrationId">,
  ): Promise<IntegrationObjectsPage> {
    const pattern = `%${input.search.replaceAll(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const where = and(
      eq(integrationObjectTable.integrationId, integration.id),
      input.search === ""
        ? undefined
        : ilike(integrationObjectTable.objectRef, pattern),
      input.scopeIds.length === 0
        ? undefined
        : inArray(agentTable.scopeId, input.scopeIds),
    );
    const [usable, rows, [count]] = await Promise.all([
      this.nativeAgentIds(integration.id),
      this.deps.database
        .select({
          objectRef: integrationObjectTable.objectRef,
          ownedAt: integrationObjectTable.ownedAt,
          agent: {
            id: agentTable.id,
            name: agentTable.name,
            kind: agentTable.kind,
            scopeId: agentTable.scopeId,
            archivedAt: agentTable.archivedAt,
          },
        })
        .from(integrationObjectTable)
        .innerJoin(
          agentTable,
          eq(agentTable.id, integrationObjectTable.agentId),
        )
        .where(where)
        .orderBy(asc(integrationObjectTable.objectRef))
        .limit(OBJECT_OWNERS_PAGE_SIZE)
        .offset((input.page - 1) * OBJECT_OWNERS_PAGE_SIZE),
      this.deps.database
        .select({ total: sql<number>`count(*)::int` })
        .from(integrationObjectTable)
        .innerJoin(
          agentTable,
          eq(agentTable.id, integrationObjectTable.agentId),
        )
        .where(where),
    ]);
    return {
      objects: rows.map(({ agent, ...row }) => ({
        ...row,
        owner: {
          id: agent.id,
          name: agent.name,
          kind: agent.kind,
          scopeId: agent.scopeId,
          archived: agent.archivedAt !== null,
        },
        skipped: ownerSkipped(agent, usable),
      })),
      total: count?.total ?? 0,
    };
  }

  async removeObject(
    integrationId: string,
    objectRef: string,
    actor?: ScopeActor,
  ): Promise<Result<boolean, { type: "NOT_ADMINISTRATOR" }>> {
    return this.deps.database.transaction(async (tx) => {
      if (actor !== undefined && !(await hasAdministration(tx, actor)))
        return err({ type: "NOT_ADMINISTRATOR" } as const);
      const removed = await tx
        .delete(integrationObjectTable)
        .where(
          and(
            eq(integrationObjectTable.integrationId, integrationId),
            eq(integrationObjectTable.objectRef, objectRef),
          ),
        )
        .returning({ objectRef: integrationObjectTable.objectRef });
      return ok(removed.length > 0);
    });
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

  async verifyComment(integration: RouteIntegration, event: InboundEvent) {
    if (!event.comment || !event.comment.body.trim()) return false;
    if (integration.kind === "notion") return true;
    const source = this.kind(integration.kind)?.commentSource;
    if (!source) return false;
    const credential = await this.credential(integration);
    if (credential.isErr()) return false;
    const outcome = await callLookup(
      source,
      event,
      {
        credential: credential.value.token,
        config: this.configOf(integration),
      },
      {
        allowedHosts: this.allowedHosts(integration),
        redact: (text) => this.deps.secrets.redactor.redact(text),
        ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
      },
    );
    return outcome.type === "ok" && outcome.value.result === true;
  }

  async commentLinks(tx: Transaction, userIds: string[]) {
    return this.#listed(undefined, userIds, tx);
  }

  async #listed(kind: string | undefined, userIds: string[], tx?: Transaction) {
    const db = tx ?? this.deps.database;
    const connection = integrationTable;
    const gitlabOrigin = sql`case when strpos(${externalIdentityTable.externalUserId}, '/') = 0 then 'https://gitlab.com' else 'https://' || split_part(${externalIdentityTable.externalUserId}, '/', 1) end`;
    const origin = sql`case ${externalIdentityTable.kind} when 'github' then 'https://api.github.com' when 'gitlab' then ${gitlabOrigin} end`;
    const oauth = db
      .select({ id: oauthAccountTable.integrationId })
      .from(oauthAccountTable)
      .innerJoin(oauthAppTable, eq(oauthAppTable.id, oauthAccountTable.appId))
      .where(sql`${origin} = any(${oauthAppTable.resourceOrigins})`);
    const shared = db
      .select({ id: connection.id })
      .from(connection)
      .where(
        and(
          eq(connection.kind, externalIdentityTable.kind),
          inArray(connection.kind, ["github", "gitlab"]),
          eq(connection.authMode, "token"),
          isNotNull(connection.credentialCiphertext),
          or(
            and(
              isNull(connection.postingAccountId),
              or(
                eq(connection.kind, "github"),
                sql`coalesce(${connection.config} #>> '{instance,0,values,url}', 'https://gitlab.com') = ${gitlabOrigin}`,
              ),
            ),
            eq(
              connection.postingAccountId,
              externalIdentityTable.externalUserId,
            ),
          ),
        ),
      );
    const query = db
      .select({
        externalUserId: externalIdentityTable.externalUserId,
        kind: externalIdentityTable.kind,
        link: sql<
          string | null
        >`case when ${notExists(shared)} and ${notExists(oauth)} then ${externalIdentityTable.createdAt}::text end`,
        userId: userTable.id,
        name: userTable.name,
        email: userTable.email,
      })
      .from(externalIdentityTable)
      .innerJoin(userTable, eq(userTable.id, externalIdentityTable.userId))
      .where(
        and(
          kind === undefined ? undefined : eq(externalIdentityTable.kind, kind),
          inArray(externalIdentityTable.externalUserId, userIds),
        ),
      );
    const rows = await (tx
      ? query.for("share", { of: externalIdentityTable })
      : query);
    return rows.map((row) => ({
      externalUserId: row.externalUserId,
      kind: row.kind,
      ...(row.link ? { link: row.link } : {}),
      userId: row.userId,
      name: senderLabel(row),
    }));
  }

  async #forgetMisses(kind: string, externalUserId: string) {
    await this.deps.database
      .delete(externalIdentityMissTable)
      .where(
        and(
          eq(externalIdentityMissTable.externalUserId, externalUserId),
          inArray(
            externalIdentityMissTable.integrationId,
            this.deps.database
              .select({ id: integrationTable.id })
              .from(integrationTable)
              .where(eq(integrationTable.kind, kind)),
          ),
        ),
      );
  }

  async #usersByEmail(emails: string[]) {
    if (emails.length === 0) return [];
    return this.deps.database
      .select({
        id: userTable.id,
        name: userTable.name,
        email: userTable.email,
      })
      .from(userTable)
      .where(
        inArray(
          sql`lower(${userTable.email})`,
          emails.map((email) => email.toLowerCase()),
        ),
      );
  }

  async #lookupEmails(
    integration: RouteIntegration,
    unknown: InboundEvent["externalUser"][],
    dryRun: boolean,
  ): Promise<Map<string, FoundLookup>> {
    const found = new Map<string, FoundLookup>();
    const source = this.kind(integration.kind)?.emailSource;
    if (source === undefined || unknown.length === 0) return found;
    const now = new Date();
    const misses = await this.deps.database
      .select()
      .from(externalIdentityMissTable)
      .where(
        and(
          eq(externalIdentityMissTable.integrationId, integration.id),
          inArray(
            externalIdentityMissTable.externalUserId,
            unknown.map((user) => user.id),
          ),
        ),
      );
    const fresh = new Map(
      misses
        .filter(
          (miss) =>
            now.getTime() - miss.checkedAt.getTime() < EMAIL_MISS_TTL_MS,
        )
        .map((miss) => [miss.externalUserId, miss.reason]),
    );
    const pending = unknown.filter((user) => {
      const reason = fresh.get(user.id);
      if (reason !== undefined) found.set(user.id, { type: reason });
      return reason === undefined;
    });
    if (pending.length === 0) return found;
    const credential = await this.credential(integration);
    if (credential.isErr()) {
      for (const user of pending)
        found.set(user.id, { type: "failed", error: credential.error });
      return found;
    }
    const redact = (text: string) => this.deps.secrets.redactor.redact(text);
    const miss = async (
      user: InboundEvent["externalUser"],
      reason: "no email" | "no match",
    ): Promise<EmailLookup> => {
      if (dryRun) return { type: reason };
      await this.deps.database
        .insert(externalIdentityMissTable)
        .values({
          integrationId: integration.id,
          externalUserId: user.id,
          reason,
          checkedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            externalIdentityMissTable.integrationId,
            externalIdentityMissTable.externalUserId,
          ],
          set: { reason, checkedAt: now },
        });
      return { type: reason };
    };
    const lookupOne = async (
      user: InboundEvent["externalUser"],
    ): Promise<FoundLookup> => {
      const outcome = await callLookup(
        source,
        {
          id: user.id,
          ...(user.handle === undefined ? {} : { handle: user.handle }),
        },
        {
          credential: credential.value.token,
          config: this.configOf(integration),
        },
        {
          allowedHosts: this.allowedHosts(integration),
          redact,
          ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
        },
      );
      if (outcome.type === "error") {
        return { type: "failed", error: redact(outcome.message) };
      }
      const email = outcome.value.result;
      if (typeof email !== "string" || email.trim() === "") {
        return miss(user, "no email");
      }
      const [match] = await this.#usersByEmail([email.trim()]);
      if (match === undefined) {
        return miss(user, "no match");
      }
      if (dryRun)
        return { type: "linked", name: senderLabel(match), userId: match.id };
      const inserted = await this.deps.database
        .insert(externalIdentityTable)
        .values({
          kind: integration.kind,
          externalUserId: user.id,
          userId: match.id,
          handle: user.handle ?? null,
          source: "email",
          email: match.email,
        })
        .onConflictDoNothing()
        .returning({ userId: externalIdentityTable.userId });
      await this.#forgetMisses(integration.kind, user.id);
      return {
        type: "linked",
        name: senderLabel(match),
        userId: match.id,
        ...(inserted.length === 0 ? { existing: true as const } : {}),
      };
    };
    for (const [index, user] of pending.entries()) {
      if (index >= EMAIL_LOOKUPS_MAX) {
        found.set(user.id, {
          type: "failed",
          error: `Looked up at most ${String(EMAIL_LOOKUPS_MAX)} senders in one request.`,
        });
        continue;
      }
      if (dryRun) {
        found.set(user.id, await lookupOne(user));
        continue;
      }
      const key = `${integration.id}:${user.id}`;
      const shared = this.#lookupsInFlight.get(key);
      if (shared !== undefined) {
        const result = await shared;
        found.set(
          user.id,
          result.type === "linked" ? { ...result, existing: true } : result,
        );
        continue;
      }
      const running = lookupOne(user).finally(() =>
        this.#lookupsInFlight.delete(key),
      );
      this.#lookupsInFlight.set(key, running);
      found.set(user.id, await running);
    }
    return found;
  }

  async route(
    integration: RouteIntegration,
    events: InboundEvent[],
    options: {
      ownersForAnySender?: boolean;
      ignorePeople?: boolean;
      senderIsEmail?: boolean;
      dryRun?: boolean;
    } = {},
  ): Promise<RoutedEvent[]> {
    if (events.length === 0) return [];
    const userIds = unique(events.map((event) => event.externalUser.id));
    const refs = unique(events.flatMap(ownerChain));
    const [listed, owners] = await Promise.all([
      this.#listed(integration.kind, userIds),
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
    const identities: {
      externalUserId: string;
      userId: string;
      name: string;
      link?: string;
    }[] = [...listed];
    const lookups = new Map<string, EmailLookup>();
    if (options.ignorePeople !== true) {
      const unknown = unique(
        userIds.filter(
          (id) => !listed.some((row) => row.externalUserId === id),
        ),
      ).map(
        (id) =>
          events.find((event) => event.externalUser.id === id)
            ?.externalUser ?? {
            id,
          },
      );
      if (options.senderIsEmail === true) {
        const users = await this.#usersByEmail(unknown.map((user) => user.id));
        for (const user of unknown) {
          const match = users.find(
            (row) => row.email.toLowerCase() === user.id.toLowerCase(),
          );
          if (match !== undefined)
            identities.push({
              externalUserId: user.id,
              userId: match.id,
              name: senderLabel(match),
            });
        }
      } else {
        const looked = await this.#lookupEmails(
          integration,
          unknown,
          options.dryRun === true,
        );
        for (const [id, { userId, existing, ...lookup }] of looked) {
          if (existing !== true) lookups.set(id, lookup);
          if (userId !== undefined && lookup.type === "linked")
            identities.push({ externalUserId: id, userId, name: lookup.name });
        }
        if ([...looked.values()].some((item) => item.type === "linked")) {
          const linked = await this.#listed(integration.kind, [
            ...looked.keys(),
          ]);
          for (const row of linked) {
            const index = identities.findIndex(
              (item) => item.externalUserId === row.externalUserId,
            );
            if (index >= 0) identities[index] = row;
          }
        }
      }
    }
    const reported = new Set<string>();
    const agents = new Map(
      (await this.deps.database.select().from(agentTable)).map((agent) => [
        agent.id,
        agent,
      ]),
    );
    const usable = await this.nativeAgentIds(integration.id);
    return events.map((event) => {
      const identity =
        options.ignorePeople === true
          ? undefined
          : identities.find(
              (row) => row.externalUserId === event.externalUser.id,
            );
      const lookup = reported.has(event.externalUser.id)
        ? undefined
        : lookups.get(event.externalUser.id);
      if (lookup?.type === "linked") reported.add(event.externalUser.id);
      const route = routeEvent({
        integration,
        known: identity !== undefined,
        mention: event.mention === true,
        ownedOnly: event.ownedOnly === true,
        ...(options.ownersForAnySender === true
          ? { ownersForAnySender: true }
          : {}),
        ownerIds: chainOwners(ownerChain(event), owners),
        agents,
        usable,
      });
      return {
        event,
        route,
        ...(event.comment ? { link: identity?.link } : {}),
        agent: route.type === "agent" ? agents.get(route.agentId) : undefined,
        human:
          identity === undefined
            ? undefined
            : { userId: identity.userId, name: identity.name },
        lookup,
      };
    });
  }

  async #lastEventRejected(triggerIds: string[]): Promise<Set<string>> {
    if (triggerIds.length === 0) return new Set();
    const reason = this.deps.database
      .select({
        reason: sql<string | null>`${triggerRunTable.inbound}->>'reason'`.as(
          "reason",
        ),
      })
      .from(triggerRunTable)
      .where(eq(triggerRunTable.triggerId, triggerTable.id))
      .orderBy(desc(triggerRunTable.startedAt), desc(triggerRunTable.id))
      .limit(1)
      .as("last_run");
    const rows = await this.deps.database
      .select({ id: triggerTable.id })
      .from(triggerTable)
      .innerJoinLateral(reason, sql`true`)
      .where(
        and(
          inArray(triggerTable.id, triggerIds),
          inArray(reason.reason, [...REJECTED_REASONS]),
        ),
      );
    return new Set(rows.map((row) => row.id));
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
          eventAgentId: integrationTable.eventAgentId,
          authMode: integrationTable.authMode,
          config: integrationTable.config,
          createdAt: integrationTable.createdAt,
          connectedAccount: integrationTable.connectedAccount,
          allowUnknownSenders: integrationTable.allowUnknownSenders,
          signingSecretIgnoredAt: integrationTable.signingSecretIgnoredAt,
          signingSecretRecordedAt: integrationTable.signingSecretRecordedAt,
          credentialSet: sql<boolean>`${integrationTable.credentialCiphertext} is not null`,
          signingSet: sql<boolean>`${integrationTable.signingCiphertext} is not null`,
        },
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
      })
      .from(integrationTable)
      .orderBy(asc(integrationTable.kind), asc(integrationTable.createdAt));
    const grants = await this.#grantDtos(rows.map((row) => row.integration.id));
    const triggers = await this.deps.triggers.forIntegrations(
      rows.map((row) => row.integration.id),
    );
    const rejected = await this.#lastEventRejected(
      triggers.map((trigger) => trigger.id),
    );
    const accounts = rows.some((row) => row.integration.kind === OAUTH_KIND)
      ? await this.deps.oauth.accounts()
      : new Map<string, OAuthAccountDto>();
    const eventAgentIds = unique(
      rows.flatMap((row) =>
        row.integration.eventAgentId === null
          ? []
          : [row.integration.eventAgentId],
      ),
    );
    const eventAgents = new Map(
      (eventAgentIds.length === 0
        ? []
        : await this.deps.database
            .select({
              id: agentTable.id,
              name: agentTable.name,
              archivedAt: agentTable.archivedAt,
            })
            .from(agentTable)
            .where(inArray(agentTable.id, eventAgentIds))
      ).map((row) => [
        row.id,
        { id: row.id, name: row.name, archived: row.archivedAt !== null },
      ]),
    );
    return rows.map((row) => {
      const { integration, hasConfigChanges } = row;
      const kind = this.kind(integration.kind);
      const config = storedConfig(kind, integration.config);
      return {
        id: integration.id,
        kind: integration.kind,
        kindName: kind?.name ?? integration.kind,
        name: integration.name,
        serviceHost:
          kind === undefined
            ? null
            : selfHostedHost(kind, configValues(config)),
        authMode: integration.authMode,
        grants: grants.get(integration.id) ?? [],
        eventAgent:
          integration.eventAgentId === null
            ? null
            : (eventAgents.get(integration.eventAgentId) ?? null),
        credential: { valueSet: integration.credentialSet },
        connectedAccount: integration.connectedAccount,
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
        configFields: (kind?.config?.fields ?? []).map((field) => {
          const fixedUrl =
            kind?.hostSetting?.fixed === true &&
            kind.hostSetting.field === field.name
              ? { origin: settingOrigin(kind, configValues(config)) ?? null }
              : null;
          return {
            name: field.name,
            label: field.label,
            description: field.description,
            columns: field.columns,
            maxRows: field.maxRows,
            rows: fixedUrl?.origin === null ? [] : (config[field.name] ?? []),
            fixedUrl,
          };
        }),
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
            lastEventRejected:
              trigger !== undefined && rejected.has(trigger.id),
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

  async #grantDtos(ids: string[]): Promise<Map<string, IntegrationGrantDto[]>> {
    const result = new Map<string, IntegrationGrantDto[]>();
    if (ids.length === 0) return result;
    const grants = await this.deps.database
      .select({
        grant: integrationGrantTable,
        agentName: agentTable.name,
        scopeName: scopeTable.name,
      })
      .from(integrationGrantTable)
      .leftJoin(agentTable, eq(agentTable.id, integrationGrantTable.agentId))
      .leftJoin(scopeTable, eq(scopeTable.id, integrationGrantTable.scopeId))
      .where(inArray(integrationGrantTable.integrationId, ids))
      .orderBy(
        asc(integrationGrantTable.grantedAt),
        asc(integrationGrantTable.id),
      );
    const scopeIds = unique(
      grants.flatMap(({ grant }) =>
        grant.scopeId === null ? [] : [grant.scopeId],
      ),
    );
    const members = new Map(
      (scopeIds.length === 0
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
            .groupBy(agentTable.scopeId)
      ).map((row) => [row.scopeId, row.total]),
    );
    for (const { grant, agentName, scopeName } of grants) {
      const list = result.get(grant.integrationId) ?? [];
      list.push({
        id: grant.id,
        recipient:
          grant.agentId === null
            ? {
                kind: "scope",
                id: grant.scopeId ?? "",
                name: scopeName ?? "",
              }
            : { kind: "agent", id: grant.agentId, name: agentName ?? "" },
        level: grant.level,
        agentCount:
          grant.scopeId === null ? null : (members.get(grant.scopeId) ?? 0),
        grantedBy: grant.grantedBy,
        grantedAt: grant.grantedAt,
      });
      result.set(grant.integrationId, list);
    }
    return result;
  }

  async #ownerData(owner: AgentRow): Promise<{ token: string }> {
    return {
      token: agentToken(owner, scopesById(await this.deps.scopes.list())),
    };
  }

  async #sender(agent: AgentRow): Promise<{ name: string; localName: string }> {
    const scope = await this.deps.scopes.get(agent.scopeId);
    return {
      name: agentLabel(agent.name, scope.isOk() ? scope.value.name : undefined),
      localName: agent.name,
    };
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
    const usable = [...(await this.nativeAgentIds(integrationId))];
    const activeOwner = this.deps.database
      .select({ id: agentTable.id })
      .from(agentTable)
      .where(
        and(
          eq(agentTable.id, integrationObjectTable.agentId),
          isNull(agentTable.archivedAt),
          usable.length === 0 ? sql`false` : inArray(agentTable.id, usable),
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
    const merged = { ...configValues(config), ...rows.value };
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
    const credential = await this.#issueCredential(integration);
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

  async #reconfigure(integrationId: string): Promise<void> {
    await this.#applySettings(await this.#grantedAgents(integrationId));
  }

  async grantedAgents(integrationIds: string[]): Promise<string[]> {
    const lists = await Promise.all(
      integrationIds.map((id) => this.#grantedAgents(id)),
    );
    return unique(lists.flat());
  }

  async applySettings(agentIds: string[]): Promise<void> {
    await this.#applySettings(agentIds);
  }

  async #applySettings(agentIds: string[]): Promise<void> {
    const ids = unique(agentIds);
    if (ids.length === 0) return;
    const agents = await this.deps.database
      .select()
      .from(agentTable)
      .where(and(inArray(agentTable.id, ids), isNull(agentTable.archivedAt)));
    for (const agent of agents) {
      await this.deps.desks.applySettings(agent);
    }
  }
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function grantMatch(principal: ConnectionPrincipal, scopeId: string): SQL {
  const scopeGrant = eq(integrationGrantTable.scopeId, scopeId);
  return principal.kind === "agent"
    ? (or(eq(integrationGrantTable.agentId, principal.id), scopeGrant) as SQL)
    : scopeGrant;
}

function uniqueRecipients(
  recipients: AgentOrScopeRecipient[],
): AgentOrScopeRecipient[] {
  const seen = new Set<string>();
  return recipients.filter((recipient) => {
    const key = `${recipient.kind}:${recipient.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
