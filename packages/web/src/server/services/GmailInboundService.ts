import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  GMAIL_LABEL_SCOPE,
  GMAIL_READ_SCOPE,
} from "@/definitions/google/google";
import {
  INTEGRATION_EVENTS_MAX,
  INTEGRATION_FIELD_MAX_LENGTH,
} from "@/definitions/integration.defn";
import { GMAIL_EVENT_RETENTION_MS } from "@/definitions/integrationEvent.defn";
import {
  GMAIL_PUSH_PUBLISHER,
  type GmailInboundDto,
} from "@/definitions/oauth.defn";
import type { Cradle } from "@/server/cradle";
import {
  gmailDeliveredTable,
  gmailEventTable,
  gmailWatchTable,
  integrationTable,
  oauthAccountTable,
  oauthAppTable,
} from "@/server/database/integration.schema";
import {
  GMAIL_API,
  type GmailCall,
  gmailEvent,
  type GmailFailure,
  type GmailMessage,
  gmailResponse,
} from "@/server/integrations/gmail";
import {
  GoogleKeys,
  type GmailPush,
  parsePush,
  verifyPushToken,
} from "@/server/integrations/googlePush";
import type { InboundEvent } from "@/server/integrations/inbound";
import { publicFetch } from "@/server/triggers/hosts";

type Deps = Pick<
  Cradle,
  "database" | "integrations" | "oauth" | "desks" | "logger" | "secrets"
>;

type GmailEventValues = typeof gmailEventTable.$inferInsert;

type WatchRow = typeof gmailWatchTable.$inferSelect;

async function loadConnection(
  database: Deps["database"],
  integrationId: string,
) {
  const [row] = await database
    .select({
      integration: integrationTable,
      account: oauthAccountTable,
      app: oauthAppTable,
    })
    .from(oauthAccountTable)
    .innerJoin(
      integrationTable,
      eq(integrationTable.id, oauthAccountTable.integrationId),
    )
    .innerJoin(oauthAppTable, eq(oauthAppTable.id, oauthAccountTable.appId))
    .where(eq(oauthAccountTable.integrationId, integrationId));
  return row;
}

type Connection = NonNullable<Awaited<ReturnType<typeof loadConnection>>>;

export type GmailInboundError =
  | { type: "INTEGRATION_NOT_FOUND" }
  | { type: "NOT_ACCOUNT_OWNER"; data: { owner: string } }
  | { type: "INBOUND_UNAVAILABLE"; data: { message: string } };

export const GMAIL_EVENT_KIND = "gmail_message";
const WATCH_TTL_MS = 7 * 24 * 60 * 60_000;
const RENEW_BEFORE_MS = 2 * 24 * 60 * 60_000;
const INBOUND_STALE_MS = 3 * 24 * 60 * 60_000;
const RENEW_INTERVAL_MS = 60 * 60_000;
const DELIVERED_TTL_MS = 30 * 24 * 60 * 60_000;
const REJECT_WINDOW_MS = 60 * 60_000;
const HISTORY_PAGES_MAX = 10;
const SKIPPED_LABELS = new Set(["SENT", "DRAFT"]);

export function gmailPushUrl(origin: string, token: string): string {
  return new URL(`/api/google/push/${token}`, origin).href;
}

export function gmailRefs(integrationId: string) {
  const mailbox = `gmail:${integrationId}`;
  return {
    mailbox,
    thread: (id: string) => `${mailbox}/thread/${id}`,
    message: (id: string) => `${mailbox}/message/${id}`,
  };
}

function canRead(granted: string[]): boolean {
  return (
    granted.includes(GMAIL_READ_SCOPE) || granted.includes(GMAIL_LABEL_SCOPE)
  );
}

function failureText(failure: GmailFailure): string {
  switch (failure.type) {
    case "unauthorized":
      return "Gmail rejected the access token.";
    case "insufficient_scope":
      return "The account has not granted Gmail read permission.";
    case "unavailable":
      return `Gmail is unavailable (${String(failure.status)}).`;
    case "invalid":
      return failure.message;
  }
}

export class GmailInboundService {
  fetch:
    | ((input: string, init?: RequestInit) => Promise<Response>)
    | undefined = undefined;
  keys = new GoogleKeys(() => this.#fetch);
  batchSize = INTEGRATION_EVENTS_MAX;
  readonly #syncing = new Map<string, Promise<void>>();
  readonly #again = new Set<string>();
  #timer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: Deps) {}

  get #fetch() {
    return this.fetch ?? this.deps.integrations.fetch ?? publicFetch;
  }

  start(): void {
    if (this.#timer !== undefined) return;
    this.#timer = setInterval(() => {
      void this.renew().catch((error: unknown) => {
        this.deps.logger.error({ err: error }, "Gmail watch renewal failed");
      });
    }, RENEW_INTERVAL_MS);
    this.#timer.unref();
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  #call(integrationId: string): GmailCall {
    let rejected: string | undefined;
    return async (method, path, body) => {
      for (let attempt = 0; ; attempt += 1) {
        const token = await this.deps.oauth.accessToken(
          integrationId,
          rejected,
        );
        if (token.isErr())
          return err({ type: "invalid", message: token.error } as const);
        let result: Result<unknown, GmailFailure>;
        try {
          const response = await this.#fetch(`${GMAIL_API}${path}`, {
            method,
            headers: {
              authorization: `Bearer ${token.value.token}`,
              ...(body === undefined
                ? {}
                : { "content-type": "application/json" }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          result = await gmailResponse(response);
        } catch {
          return err({ type: "unavailable", status: 0 } as const);
        }
        if (
          result.isErr() &&
          result.error.type === "unauthorized" &&
          attempt === 0
        ) {
          rejected = token.value.token;
          continue;
        }
        return result;
      }
    };
  }

  #connection(integrationId: string) {
    return loadConnection(this.deps.database, integrationId);
  }

  async states(ids: string[]): Promise<Map<string, GmailInboundDto>> {
    if (ids.length === 0) return new Map();
    const rows = await this.deps.database
      .select()
      .from(gmailWatchTable)
      .where(inArray(gmailWatchTable.integrationId, ids));
    return new Map(
      rows.map((row) => [
        row.integrationId,
        {
          enabledAt: row.enabledAt,
          watching: row.expiresAt !== null,
          lastNotificationAt: row.lastNotificationAt,
          stale:
            row.expiresAt !== null &&
            row.error === null &&
            Date.now() - (row.lastNotificationAt ?? row.enabledAt).getTime() >
              INBOUND_STALE_MS,
          error: row.error,
          errorAt: row.errorAt,
          gap:
            row.gapFrom === null || row.gapTo === null
              ? null
              : { from: row.gapFrom, to: row.gapTo },
        },
      ]),
    );
  }

  async #owned(
    integrationId: string,
    userId: string,
  ): Promise<Result<Connection, GmailInboundError>> {
    const row = await this.#connection(integrationId);
    if (row === undefined) return err({ type: "INTEGRATION_NOT_FOUND" });
    if (row.account.ownerId !== userId) {
      const owner = await this.deps.oauth.ownerOf(integrationId);
      return err({
        type: "NOT_ACCOUNT_OWNER",
        data: { owner: owner?.name ?? "" },
      });
    }
    return ok(row);
  }

  async enable(
    integrationId: string,
    userId: string,
  ): Promise<Result<void, GmailInboundError>> {
    const owned = await this.#owned(integrationId, userId);
    if (owned.isErr()) return err(owned.error);
    const { app, account } = owned.value;
    const unavailable = (message: string) =>
      err({ type: "INBOUND_UNAVAILABLE" as const, data: { message } });
    if (app.provider !== "google")
      return unavailable("Inbound mail needs a Google account.");
    if (app.pushTopic === null || app.pushServiceAccount === null)
      return unavailable(`Set up Gmail push on ${app.name} first.`);
    if (!canRead(account.grantedScopes))
      return unavailable("Grant Gmail read permission first.");
    const now = new Date();
    const [inserted] = await this.deps.database
      .insert(gmailWatchTable)
      .values({ integrationId, enabledAt: now })
      .onConflictDoNothing()
      .returning();
    if (inserted !== undefined)
      await this.deps.integrations.setAllowUnknownSenders(
        integrationId,
        true,
        userId,
      );
    await this.rewatch(integrationId);
    return ok(undefined);
  }

  async disable(
    integrationId: string,
    userId: string,
  ): Promise<Result<void, GmailInboundError>> {
    const owned = await this.#owned(integrationId, userId);
    if (owned.isErr()) return err(owned.error);
    await this.stopWatch(integrationId);
    return ok(undefined);
  }

  async retry(
    integrationId: string,
    userId: string,
  ): Promise<Result<void, GmailInboundError>> {
    const owned = await this.#owned(integrationId, userId);
    if (owned.isErr()) return err(owned.error);
    await this.rewatch(integrationId);
    return ok(undefined);
  }

  async stopWatch(integrationId: string): Promise<void> {
    const [removed] = await this.deps.database
      .delete(gmailWatchTable)
      .where(eq(gmailWatchTable.integrationId, integrationId))
      .returning();
    await this.#abandonPending(integrationId);
    if (removed?.expiresAt == null) return;
    const stopped = await this.#call(integrationId)("POST", "/stop");
    if (stopped.isErr())
      this.deps.logger.warn(
        { integrationId, error: failureText(stopped.error) },
        "Gmail watch stop failed; it expires at Google within 7 days",
      );
  }

  async watch(integrationId: string, now = new Date()): Promise<void> {
    const row = await this.#connection(integrationId);
    const [state] = await this.deps.database
      .select()
      .from(gmailWatchTable)
      .where(eq(gmailWatchTable.integrationId, integrationId));
    if (row === undefined || state === undefined) return;
    if (row.account.reconnectRequiredAt !== null) {
      await this.deps.database
        .update(gmailWatchTable)
        .set({ expiresAt: null, pausedAt: state.pausedAt ?? now })
        .where(eq(gmailWatchTable.integrationId, integrationId));
      return;
    }
    const live = state.expiresAt !== null && state.expiresAt > now;
    const fail = async (message: string) => {
      await this.deps.database
        .update(gmailWatchTable)
        .set({
          error: message,
          errorAt: now,
          watchFailed: true,
          ...(live ? {} : { expiresAt: null }),
        })
        .where(eq(gmailWatchTable.integrationId, integrationId));
    };
    if (row.app.pushTopic === null)
      return fail(`Gmail push is not set up on ${row.app.name}.`);
    if (!canRead(row.account.grantedScopes))
      return fail("The account has not granted Gmail read permission.");
    const watched = await this.#call(integrationId)("POST", "/watch", {
      topicName: row.app.pushTopic,
      labelIds: ["INBOX"],
      labelFilterBehavior: "include",
    });
    if (watched.isErr()) {
      const text = failureText(watched.error);
      return fail(
        /not found/i.test(text)
          ? `Gmail could not find the push topic ${row.app.pushTopic}.`
          : /permission|forbidden|403/i.test(text)
            ? `Gmail cannot publish to ${row.app.pushTopic}. Give ${GMAIL_PUSH_PUBLISHER} the Pub/Sub Publisher role on it.`
            : text,
      );
    }
    const { historyId, expiration } = watched.value as {
      historyId?: string;
      expiration?: string;
    };
    const paused = state.pausedAt !== null;
    const keepCursor = state.historyId !== null && !paused;
    await this.deps.database
      .update(gmailWatchTable)
      .set({
        expiresAt: new Date(Number(expiration ?? now.getTime() + WATCH_TTL_MS)),
        error: null,
        errorAt: null,
        watchFailed: false,
        pausedAt: null,
        ...(keepCursor ? {} : { historyId: historyId ?? null }),
        ...(paused && state.historyId !== null
          ? { gapFrom: state.lastSyncAt ?? state.enabledAt, gapTo: now }
          : {}),
      })
      .where(eq(gmailWatchTable.integrationId, integrationId));
    if (!keepCursor) await this.#abandonPending(integrationId);
  }

  async rewatch(integrationId: string): Promise<void> {
    try {
      await this.watch(integrationId);
    } catch (error) {
      this.deps.logger.error(
        { err: error, integrationId },
        "Gmail watch failed",
      );
    }
  }

  async renew(now = new Date()): Promise<void> {
    const due = await this.deps.database
      .select({ id: gmailWatchTable.integrationId, row: gmailWatchTable })
      .from(gmailWatchTable)
      .innerJoin(
        oauthAccountTable,
        eq(oauthAccountTable.integrationId, gmailWatchTable.integrationId),
      )
      .where(
        sql`${oauthAccountTable.reconnectRequiredAt} is null and (${gmailWatchTable.expiresAt} is null or ${gmailWatchTable.expiresAt} < ${new Date(now.getTime() + RENEW_BEFORE_MS)})`,
      );
    for (const { id } of due) await this.rewatch(id);
    await this.deps.database
      .update(gmailWatchTable)
      .set({ expiresAt: null })
      .where(lt(gmailWatchTable.expiresAt, now));
    const live = await this.deps.database
      .select({ id: gmailWatchTable.integrationId })
      .from(gmailWatchTable)
      .innerJoin(
        oauthAccountTable,
        eq(oauthAccountTable.integrationId, gmailWatchTable.integrationId),
      )
      .where(
        and(
          isNotNull(gmailWatchTable.expiresAt),
          isNull(oauthAccountTable.reconnectRequiredAt),
        ),
      );
    for (const { id } of live) await this.sync(id);
    await this.deps.database
      .update(gmailWatchTable)
      .set({
        expiresAt: null,
        pausedAt: sql`coalesce(${gmailWatchTable.pausedAt}, ${now})`,
      })
      .where(
        and(
          isNotNull(gmailWatchTable.expiresAt),
          inArray(
            gmailWatchTable.integrationId,
            this.deps.database
              .select({ id: oauthAccountTable.integrationId })
              .from(oauthAccountTable)
              .where(isNotNull(oauthAccountTable.reconnectRequiredAt)),
          ),
        ),
      );
    await this.deps.database
      .delete(gmailDeliveredTable)
      .where(
        lt(
          gmailDeliveredTable.deliveredAt,
          new Date(now.getTime() - DELIVERED_TTL_MS),
        ),
      );
    await this.deps.database
      .delete(gmailEventTable)
      .where(
        lt(
          gmailEventTable.receivedAt,
          new Date(now.getTime() - GMAIL_EVENT_RETENTION_MS),
        ),
      );
  }

  async #reject(appId: string, reason: string, now: Date): Promise<void> {
    await this.deps.database
      .update(oauthAppTable)
      .set({
        pushRejectedAt: now,
        pushRejectReason: reason,
        pushRejectCount: sql`case when ${oauthAppTable.pushRejectWindowAt} is null or ${oauthAppTable.pushRejectWindowAt} < ${new Date(now.getTime() - REJECT_WINDOW_MS)} then 1 else ${oauthAppTable.pushRejectCount} + 1 end`,
        pushRejectWindowAt: sql`case when ${oauthAppTable.pushRejectWindowAt} is null or ${oauthAppTable.pushRejectWindowAt} < ${new Date(now.getTime() - REJECT_WINDOW_MS)} then ${now} else ${oauthAppTable.pushRejectWindowAt} end`,
      })
      .where(eq(oauthAppTable.id, appId));
  }

  async receive(input: {
    token: string;
    origin: string;
    authorization: string | null;
    body: unknown;
  }): Promise<{ status: number; sync?: Promise<void> }> {
    const now = new Date();
    const [app] = await this.deps.database
      .select()
      .from(oauthAppTable)
      .where(eq(oauthAppTable.pushToken, input.token));
    if (app?.pushServiceAccount == null) return { status: 404 };
    const verified = await verifyPushToken(
      input.authorization,
      {
        audience: gmailPushUrl(input.origin, input.token),
        email: app.pushServiceAccount,
      },
      this.keys,
      now.getTime(),
    );
    if (verified.isErr()) {
      await this.#reject(app.id, verified.error, now);
      return { status: 401 };
    }
    const push = parsePush(input.body);
    if (push === undefined) {
      await this.#reject(app.id, "The push had no Gmail notification.", now);
      return { status: 400 };
    }
    await this.deps.database
      .update(oauthAppTable)
      .set({ lastPushAt: now })
      .where(eq(oauthAppTable.id, app.id));
    const matches = await this.deps.database
      .select({ id: gmailWatchTable.integrationId })
      .from(gmailWatchTable)
      .innerJoin(
        oauthAccountTable,
        eq(oauthAccountTable.integrationId, gmailWatchTable.integrationId),
      )
      .where(
        and(
          eq(oauthAccountTable.appId, app.id),
          sql`lower(${oauthAccountTable.accountLabel}) = ${push.emailAddress.toLowerCase()}`,
          isNotNull(gmailWatchTable.expiresAt),
        ),
      );
    if (matches.length === 0) return { status: 204 };
    await this.deps.database
      .update(gmailWatchTable)
      .set({ lastNotificationAt: now })
      .where(
        inArray(
          gmailWatchTable.integrationId,
          matches.map((row) => row.id),
        ),
      );
    const sync = Promise.all(
      matches.map((row) => this.sync(row.id, push)),
    ).then(() => undefined);
    return { status: 204, sync };
  }

  sync(integrationId: string, push?: GmailPush): Promise<void> {
    const running = this.#syncing.get(integrationId);
    if (running !== undefined) {
      this.#again.add(integrationId);
      return running;
    }
    const next = (async () => {
      try {
        let pending = push;
        do {
          this.#again.delete(integrationId);
          await this.#syncOnce(integrationId, pending);
          pending = undefined;
        } while (this.#again.has(integrationId));
      } catch (error) {
        this.deps.logger.error(
          { err: error, integrationId },
          "Gmail sync failed",
        );
      } finally {
        this.#syncing.delete(integrationId);
      }
    })();
    this.#syncing.set(integrationId, next);
    return next;
  }

  async #syncOnce(integrationId: string, push?: GmailPush): Promise<void> {
    const now = new Date();
    const [state] = await this.deps.database
      .select()
      .from(gmailWatchTable)
      .where(eq(gmailWatchTable.integrationId, integrationId));
    if (state?.historyId == null || state.expiresAt === null) return;
    if (push !== undefined && BigInt(push.historyId) <= BigInt(state.historyId))
      return;
    const row = await this.#connection(integrationId);
    if (row === undefined) return;
    const call = this.#call(integrationId);
    const added: { id: string; threadId: string }[] = [];
    const own: string[] = [];
    let cursor = state.historyId;
    let lastRecord: string | undefined;
    let pageToken: string | undefined;
    for (let page = 0; page < HISTORY_PAGES_MAX; page += 1) {
      const params = new URLSearchParams({
        startHistoryId: state.historyId,
        historyTypes: "messageAdded",
        labelId: "INBOX",
        maxResults: "500",
      });
      if (pageToken !== undefined) params.set("pageToken", pageToken);
      const listed = await call("GET", `/history?${params.toString()}`);
      if (listed.isErr()) {
        if (listed.error.type === "invalid" && listed.error.status === 404) {
          await this.#resetCursor(state, call, now);
          return;
        }
        await this.#recordError(integrationId, failureText(listed.error), now);
        return;
      }
      const body = listed.value as {
        history?: {
          id?: string;
          messagesAdded?: { message?: GmailMessage }[];
        }[];
        historyId?: string;
        nextPageToken?: string;
      };
      for (const entry of body.history ?? []) {
        if (entry.id !== undefined) lastRecord = entry.id;
        for (const item of entry.messagesAdded ?? []) {
          const message = item.message;
          if (message === undefined) continue;
          if ((message.labelIds ?? []).some((id) => SKIPPED_LABELS.has(id))) {
            own.push(message.id);
            continue;
          }
          added.push({ id: message.id, threadId: message.threadId });
        }
      }
      pageToken = body.nextPageToken;
      if (pageToken === undefined) {
        if (body.historyId !== undefined) cursor = body.historyId;
        break;
      }
    }
    if (pageToken !== undefined && lastRecord !== undefined)
      cursor = lastRecord;
    await this.#recordOwn(integrationId, row.account.accountLabel, own, now);
    const fresh = await this.#undelivered(integrationId, added);
    const batch = fresh.slice(0, this.batchSize);
    const delivered = await this.#deliver(row, batch, call, now);
    const complete = delivered && fresh.length <= this.batchSize;
    const [current] = await this.deps.database
      .update(gmailWatchTable)
      .set({
        ...(complete ? { historyId: cursor } : {}),
        ...(complete && !state.watchFailed
          ? { error: null, errorAt: null }
          : {}),
        lastSyncAt: now,
      })
      .where(eq(gmailWatchTable.integrationId, integrationId))
      .returning({ historyId: gmailWatchTable.historyId });
    if (!delivered && current?.historyId !== state.historyId)
      await this.#abandonPending(integrationId);
    if (delivered && (!complete || pageToken !== undefined))
      this.#again.add(integrationId);
  }

  async #undelivered(
    integrationId: string,
    added: { id: string; threadId: string }[],
  ) {
    const unique = [...new Map(added.map((item) => [item.id, item])).values()];
    if (unique.length === 0) return [];
    const seen = await this.deps.database
      .select({ id: gmailDeliveredTable.messageId })
      .from(gmailDeliveredTable)
      .where(
        and(
          eq(gmailDeliveredTable.integrationId, integrationId),
          inArray(
            gmailDeliveredTable.messageId,
            unique.map((item) => item.id),
          ),
        ),
      );
    const done = new Set(seen.map((item) => item.id));
    return unique.filter((item) => !done.has(item.id));
  }

  async #resetCursor(state: WatchRow, call: GmailCall, now: Date) {
    const profile = await call("GET", "/profile");
    if (profile.isErr()) {
      await this.#recordError(
        state.integrationId,
        failureText(profile.error),
        now,
      );
      return;
    }
    const { historyId } = profile.value as { historyId?: string };
    await this.deps.database
      .update(gmailWatchTable)
      .set({
        historyId: historyId ?? state.historyId,
        gapFrom: state.lastSyncAt ?? state.enabledAt,
        gapTo: now,
        lastSyncAt: now,
      })
      .where(eq(gmailWatchTable.integrationId, state.integrationId));
    await this.#abandonPending(state.integrationId);
  }

  async #recordError(integrationId: string, text: string, now: Date) {
    const message = this.deps.secrets.redactor.redact(text);
    this.deps.logger.warn(
      { integrationId, error: message },
      "Gmail sync failed",
    );
    await this.deps.database
      .update(gmailWatchTable)
      .set({ error: message, errorAt: now })
      .where(eq(gmailWatchTable.integrationId, integrationId));
  }

  async #deliver(
    row: Connection,
    batch: { id: string; threadId: string }[],
    call: GmailCall,
    now: Date,
  ): Promise<boolean> {
    const refs = gmailRefs(row.integration.id);
    const own = row.account.accountLabel.toLowerCase();
    for (const item of batch) {
      const record = (
        values: Omit<GmailEventValues, "integrationId" | "messageId">,
      ) =>
        this.#recordEvent({
          integrationId: row.integration.id,
          messageId: item.id,
          ...values,
        });
      const fetched = await call(
        "GET",
        `/messages/${encodeURIComponent(item.id)}?format=full`,
      );
      if (fetched.isErr()) {
        if (fetched.error.type === "invalid" && fetched.error.status === 404) {
          await record({
            receivedAt: now,
            outcome: "skipped",
            reason: "unreadable",
          });
          await this.#markDelivered(row.integration.id, item.id, now);
          continue;
        }
        await record({
          receivedAt: now,
          outcome: "failed",
          error: this.deps.secrets.redactor.redact(failureText(fetched.error)),
        });
        await this.#recordError(
          row.integration.id,
          failureText(fetched.error),
          now,
        );
        return false;
      }
      const message = fetched.value as GmailMessage;
      const { sender, text, authenticated } = gmailEvent(
        message,
        row.account.accountLabel,
      );
      const usableAddress =
        sender.address.length <= INTEGRATION_FIELD_MAX_LENGTH;
      const from = {
        receivedAt: now,
        senderAddress: this.#clean(sender.address),
        senderName: this.#clean(sender.name),
        senderVerified:
          authenticated &&
          usableAddress &&
          this.deps.secrets.redactor.redact(sender.address) === sender.address,
      };
      if (
        (sender.address === own && authenticated) ||
        (message.labelIds ?? []).some((id) => SKIPPED_LABELS.has(id)) ||
        sender.address === ""
      ) {
        await record({
          ...from,
          ...(sender.address === ""
            ? { outcome: "skipped", reason: "unknown sender" }
            : { outcome: "ignored", reason: "own action" }),
        });
        await this.#markDelivered(row.integration.id, item.id, now);
        continue;
      }
      const event: InboundEvent = {
        externalUser: {
          id: sender.address.slice(0, 200),
          ...(sender.name === ""
            ? {}
            : { displayName: sender.name.slice(0, 200) }),
        },
        objectRef: refs.message(message.id),
        parentRef: refs.thread(message.threadId),
        ancestorRefs: [refs.mailbox],
        kind: GMAIL_EVENT_KIND,
        text: this.deps.secrets.redactor.redact(text),
      };
      const [routed] = await this.deps.integrations.route(
        row.integration,
        [event],
        authenticated && usableAddress
          ? { ownersForAnySender: true, senderIsEmail: true }
          : { ownersForAnySender: true, ignorePeople: true },
      );
      if (routed?.agent !== undefined && routed.route.type === "agent") {
        const sent = await this.deps.desks.send(routed.agent.id, {
          content: event.text,
          requestId: `gmail:${row.integration.id}:${message.id}`,
          from: {
            type: "external",
            integrationId: row.integration.id,
            kind: "gmail",
            externalUser: {
              id: this.#clean(sender.address) ?? "",
              ...(from.senderName === null
                ? {}
                : { displayName: from.senderName }),
            },
            objectRef: event.objectRef,
            eventKind: GMAIL_EVENT_KIND,
            ...(routed.human === undefined ? {} : { human: routed.human }),
          },
        });
        if (sent.isErr() && sent.error.type !== "AGENT_ARCHIVED") {
          await record({
            ...from,
            outcome: "pending",
            error: "The agent could not take the message.",
            agentId: routed.agent.id,
          });
          await this.#recordError(
            row.integration.id,
            "A message could not be delivered to an agent.",
            now,
          );
          return false;
        }
        await record({
          ...from,
          ...(sent.isErr()
            ? { outcome: "skipped", reason: "agent archived" }
            : { outcome: "delivered" }),
          agentId: routed.agent.id,
        });
      } else {
        await record({
          ...from,
          outcome: "skipped",
          reason:
            routed?.route.type === "unknown sender"
              ? authenticated
                ? "unknown sender"
                : "failed sender check"
              : routed?.route.type === "no receiver" &&
                  routed.route.reason === "archived"
                ? "agent archived"
                : "no event agent",
        });
        this.deps.logger.info(
          {
            integrationId: row.integration.id,
            objectRef: event.objectRef,
            route: routed?.route.type,
          },
          "Gmail message woke no agent",
        );
      }
      await this.#markDelivered(row.integration.id, item.id, now);
    }
    return true;
  }

  #clean(text: string): string | null {
    const clean = this.deps.secrets.redactor.redact(text).slice(0, 200);
    return clean === "" ? null : clean;
  }

  async #recordOwn(
    integrationId: string,
    address: string,
    messageIds: string[],
    now: Date,
  ) {
    if (messageIds.length === 0) return;
    await this.deps.database
      .insert(gmailEventTable)
      .values(
        messageIds.map((messageId) => ({
          integrationId,
          messageId,
          receivedAt: now,
          senderAddress: this.#clean(address),
          outcome: "ignored" as const,
          reason: "own action" as const,
        })),
      )
      .onConflictDoNothing();
  }

  async #abandonPending(integrationId: string) {
    await this.deps.database
      .update(gmailEventTable)
      .set({ outcome: "failed" })
      .where(
        and(
          eq(gmailEventTable.integrationId, integrationId),
          eq(gmailEventTable.outcome, "pending"),
        ),
      );
  }

  async #recordEvent(values: GmailEventValues) {
    const { integrationId: _id, messageId: _message, ...changes } = values;
    await this.deps.database
      .insert(gmailEventTable)
      .values(values)
      .onConflictDoUpdate({
        target: [gmailEventTable.integrationId, gmailEventTable.messageId],
        set: {
          reason: null,
          error: null,
          agentId: null,
          ...changes,
          receivedAt: sql`${gmailEventTable.receivedAt}`,
        },
      });
  }

  async #markDelivered(integrationId: string, messageId: string, now: Date) {
    await this.deps.database
      .insert(gmailDeliveredTable)
      .values({ integrationId, messageId, deliveredAt: now })
      .onConflictDoNothing();
  }
}
