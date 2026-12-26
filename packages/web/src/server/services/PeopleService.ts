import { and, asc, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { err, type Result } from "neverthrow";

import {
  type ExternalIdentityDto,
  type ExternalIdentityRef,
  INTEGRATION_FIELD_MAX_LENGTH,
  type PersonDto,
  type SuggestedAccountDto,
} from "@/definitions/integration.defn";
import type { Cradle } from "@/server/cradle";
import { userTable } from "@/server/database/auth.schema";
import {
  externalIdentityTable,
  gmailEventTable,
  integrationTable,
} from "@/server/database/integration.schema";
import {
  triggerRunTable,
  triggerTable,
} from "@/server/database/trigger.schema";
import {
  canonicalExternalUserId,
  OAUTH_KIND,
} from "@/server/integrations/oauthKind";
import { mayHoldRedactedPart } from "@/server/secrets/Redactor";
import type { IdentityError } from "@/server/services/IntegrationService";

type Deps = Pick<Cradle, "database" | "integrations" | "secrets">;

type Sender = {
  id: string | null;
  handle: string | null;
  name: string | null;
  at: Date;
};

const SUGGESTION_WINDOW_MS = 30 * 24 * 60 * 60_000;
const SUGGESTION_EVENT_LIMIT = 500;

export class PeopleService {
  constructor(private readonly deps: Deps) {}

  async list(): Promise<PersonDto[]> {
    const [users, identities] = await Promise.all([
      this.deps.database
        .select({
          id: userTable.id,
          name: userTable.name,
          email: userTable.email,
        })
        .from(userTable)
        .orderBy(asc(userTable.name), asc(userTable.email)),
      this.deps.database
        .select({
          userId: externalIdentityTable.userId,
          kind: externalIdentityTable.kind,
          externalUserId: externalIdentityTable.externalUserId,
          handle: externalIdentityTable.handle,
          source: externalIdentityTable.source,
          email: externalIdentityTable.email,
          linkedAt: externalIdentityTable.createdAt,
        })
        .from(externalIdentityTable)
        .orderBy(
          asc(externalIdentityTable.kind),
          asc(externalIdentityTable.createdAt),
        ),
    ]);
    const accounts = Map.groupBy(identities, (identity) => identity.userId);
    return users.map((user) => ({
      ...user,
      accounts: (accounts.get(user.id) ?? []).map(
        ({ userId: _userId, ...account }) => account,
      ),
    }));
  }

  async suggestions(
    kind: string,
    now = new Date(),
  ): Promise<SuggestedAccountDto[]> {
    const since = new Date(now.getTime() - SUGGESTION_WINDOW_MS);
    const [senders, linked] = await Promise.all([
      kind === OAUTH_KIND
        ? this.#mailSenders(since)
        : this.#webhookSenders(kind, since),
      this.deps.database
        .select({ id: externalIdentityTable.externalUserId })
        .from(externalIdentityTable)
        .where(eq(externalIdentityTable.kind, kind)),
    ]);
    const skipped = new Set(linked.map((row) => row.id));
    const found: SuggestedAccountDto[] = [];
    const clean = (text: string | null) =>
      text === null
        ? null
        : this.deps.secrets.redactor
            .redact(text)
            .slice(0, INTEGRATION_FIELD_MAX_LENGTH);
    for (const { id, handle, name, at } of senders) {
      if (
        id === null ||
        id === "" ||
        id.length >= INTEGRATION_FIELD_MAX_LENGTH ||
        skipped.has(id) ||
        mayHoldRedactedPart(this.deps.secrets.redactor.redact(id))
      )
        continue;
      skipped.add(id);
      const shownHandle = clean(handle);
      found.push({
        id,
        handle: shownHandle,
        label: clean(name) ?? shownHandle ?? id,
        lastEventAt: at,
      });
    }
    return found;
  }

  async linkSuggested(
    userId: string,
    ref: ExternalIdentityRef,
  ): Promise<
    Result<ExternalIdentityDto, IdentityError | { type: "NOT_SUGGESTED" }>
  > {
    const id = canonicalExternalUserId(ref.kind, ref.externalUserId);
    const suggested = (await this.suggestions(ref.kind)).find(
      (account) => account.id === id,
    );
    if (suggested === undefined) return err({ type: "NOT_SUGGESTED" });
    const handle =
      suggested.handle ??
      (ref.kind === OAUTH_KIND || suggested.label === id
        ? null
        : suggested.label);
    return this.deps.integrations.addIdentity(userId, {
      kind: ref.kind,
      externalUserId: id,
      ...(handle === null ? {} : { handle }),
    });
  }

  async #mailSenders(since: Date): Promise<Sender[]> {
    const rows = await this.deps.database
      .select({
        id: gmailEventTable.senderAddress,
        name: gmailEventTable.senderName,
        at: gmailEventTable.receivedAt,
      })
      .from(gmailEventTable)
      .where(
        and(
          eq(gmailEventTable.senderVerified, true),
          isNotNull(gmailEventTable.senderAddress),
          inArray(gmailEventTable.outcome, [
            "delivered",
            "skipped",
            "failed",
            "pending",
          ]),
          gte(gmailEventTable.receivedAt, since),
        ),
      )
      .orderBy(desc(gmailEventTable.receivedAt))
      .limit(SUGGESTION_EVENT_LIMIT);
    return rows.map((row) => ({ ...row, handle: null }));
  }

  async #webhookSenders(kind: string, since: Date): Promise<Sender[]> {
    const sender = sql`${triggerRunTable.inbound}->'externalUser'`;
    return this.deps.database
      .select({
        id: sql<string | null>`${sender}->>'id'`,
        handle: sql<string | null>`${sender}->>'handle'`,
        name: sql<string | null>`${sender}->>'displayName'`,
        at: triggerRunTable.startedAt,
      })
      .from(triggerRunTable)
      .innerJoin(triggerTable, eq(triggerTable.id, triggerRunTable.triggerId))
      .innerJoin(
        integrationTable,
        eq(integrationTable.id, triggerTable.integrationId),
      )
      .where(
        and(
          eq(integrationTable.kind, kind),
          gte(triggerRunTable.startedAt, since),
          sql`${sender}->>'id' is not null`,
          sql`coalesce(${triggerRunTable.inbound}->>'reason', 'unreadable') = 'unreadable'`,
        ),
      )
      .orderBy(desc(triggerRunTable.startedAt))
      .limit(SUGGESTION_EVENT_LIMIT);
  }
}
