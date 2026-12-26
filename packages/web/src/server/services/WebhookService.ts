import { randomUUID } from "node:crypto";

import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
  sql,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { WebhookRefusalReason } from "@/definitions/integrationEvent.defn";
import type {
  TriggerResponse,
  TriggerRunStatus,
} from "@/definitions/trigger.defn";
import type { Cradle } from "@/server/cradle";
import {
  triggerRunTable,
  triggerTable,
} from "@/server/database/trigger.schema";
import {
  webhookRequestTable,
  webhookTable,
} from "@/server/database/webhook.schema";
import type { Trigger, TriggerRunRow } from "@/server/services/TriggerService";
import {
  RunRefused,
  signingKeyMissing,
} from "@/server/services/webhookSigning";
import type { HandlerRequest } from "@/server/triggers/handlerSandbox";

type Deps = Pick<Cradle, "database" | "triggers" | "logger">;

export const WEBHOOK_RATE_WINDOW_MS = 60 * 60 * 1000;
export const WEBHOOK_RECOVER_AFTER_MS = 60 * 1000;

export type WebhookRequestRow = typeof webhookRequestTable.$inferSelect;

export type WebhookReceiveInput = {
  token: string;
  method: string;
  query: string;
  headers: [string, string][];
  contentLength: number | undefined;
  body: ReadableStream<Uint8Array> | null;
};

export type WebhookReceiveError =
  | { type: "WEBHOOK_NOT_FOUND" }
  | { type: "WEBHOOK_PAUSED" }
  | { type: "SIGNING_KEY_MISSING" }
  | { type: "BODY_TOO_LARGE" }
  | { type: "RATE_LIMITED"; data: { retryAfterSeconds: number } };

export type WebhookRequestWithRun = WebhookRequestRow & {
  runId: string | null;
  runStatus: TriggerRunStatus | null;
};

export class WebhookService {
  readonly #inFlight = new Set<string>();
  readonly #queues = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: Deps) {}

  async receive(
    input: WebhookReceiveInput,
    now = new Date(),
  ): Promise<Result<TriggerResponse | null, WebhookReceiveError>> {
    const { database, triggers } = this.deps;
    const [webhook] = await database
      .select()
      .from(webhookTable)
      .where(eq(webhookTable.token, input.token));
    if (webhook === undefined) return err({ type: "WEBHOOK_NOT_FOUND" });
    const found = await triggers.get(webhook.triggerId);
    if (found.isErr()) return err({ type: "WEBHOOK_NOT_FOUND" });
    const trigger = found.value;
    if (trigger.pausedAt !== null) {
      await this.#refused(trigger.id, "paused", now);
      return err({ type: "WEBHOOK_PAUSED" });
    }
    if (
      trigger.ownerAgentId === null &&
      trigger.webhook?.signingState === "missing"
    )
      return err({ type: "SIGNING_KEY_MISSING" });

    const since = new Date(now.getTime() - WEBHOOK_RATE_WINDOW_MS);
    const recent = await database
      .select({ receivedAt: webhookRequestTable.receivedAt })
      .from(webhookRequestTable)
      .where(
        and(
          eq(webhookRequestTable.triggerId, trigger.id),
          gt(webhookRequestTable.receivedAt, since),
        ),
      )
      .orderBy(webhookRequestTable.receivedAt);
    if (recent.length >= webhook.maxRequestsPerHour) {
      const oldest = recent[recent.length - webhook.maxRequestsPerHour];
      const freeAt =
        (oldest?.receivedAt.getTime() ?? now.getTime()) +
        WEBHOOK_RATE_WINDOW_MS;
      await this.#refused(trigger.id, "rate limit", now);
      return err({
        type: "RATE_LIMITED",
        data: {
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((freeAt - now.getTime()) / 1000),
          ),
        },
      });
    }
    if (
      input.contentLength !== undefined &&
      input.contentLength > webhook.maxBodyBytes
    ) {
      await this.#refused(trigger.id, "too large", now);
      return err({ type: "BODY_TOO_LARGE" });
    }
    const body = await readLimited(input.body, webhook.maxBodyBytes);
    if (body === undefined) {
      await this.#refused(trigger.id, "too large", now);
      return err({ type: "BODY_TOO_LARGE" });
    }

    const id = randomUUID();
    const headers = input.headers.filter(
      ([name]) => name.toLowerCase() !== "cookie",
    );
    await database.insert(webhookRequestTable).values({
      id,
      triggerId: trigger.id,
      receivedAt: now,
      method: input.method,
      query: input.query,
      headers,
      body: isNotionVerification(trigger, body)
        ? Buffer.alloc(0)
        : Buffer.from(body),
      bodySize: body.byteLength,
    });
    await database
      .update(webhookTable)
      .set({
        requestCount: sql`${webhookTable.requestCount} + 1`,
        lastRequestAt: now,
      })
      .where(eq(webhookTable.triggerId, trigger.id));

    let run;
    try {
      run = await this.#run(
        trigger,
        { id, method: input.method, query: input.query, headers, body },
        now,
      );
    } catch (error) {
      if (!(error instanceof RunRefused)) throw error;
      await database.transaction(async (tx) => {
        await tx
          .delete(webhookRequestTable)
          .where(eq(webhookRequestTable.id, id));
        await tx
          .update(webhookTable)
          .set({ requestCount: sql`${webhookTable.requestCount} - 1` })
          .where(eq(webhookTable.triggerId, trigger.id));
      });
      return err({
        type:
          error.reason === "SIGNING_KEY_MISSING"
            ? "SIGNING_KEY_MISSING"
            : "WEBHOOK_NOT_FOUND",
      });
    }
    return ok(run?.status === "failed" ? null : (run?.response ?? null));
  }

  async #refused(
    triggerId: string,
    reason: WebhookRefusalReason,
    now: Date,
  ): Promise<void> {
    await this.deps.database
      .update(webhookTable)
      .set({ lastRefusedAt: now, lastRefusedReason: reason })
      .where(
        and(
          eq(webhookTable.triggerId, triggerId),
          or(
            isNull(webhookTable.lastRefusedAt),
            lte(webhookTable.lastRefusedAt, now),
          ),
        ),
      );
  }

  async requests(
    triggerId: string,
    limit: number,
  ): Promise<WebhookRequestWithRun[]> {
    const rows = await this.deps.database
      .select()
      .from(webhookRequestTable)
      .where(eq(webhookRequestTable.triggerId, triggerId))
      .orderBy(
        desc(webhookRequestTable.receivedAt),
        desc(webhookRequestTable.id),
      )
      .limit(limit);
    return this.#withRuns(rows);
  }

  async history(
    triggerId: string,
    options: {
      results?: TriggerRunStatus[] | undefined;
      page: number;
      limit: number;
    },
  ): Promise<{
    entries: { request: WebhookRequestWithRun; run: TriggerRunRow | null }[];
    total: number;
  }> {
    const { database } = this.deps;
    const joined = and(
      eq(triggerRunTable.triggerId, webhookRequestTable.triggerId),
      eq(
        triggerRunTable.runKey,
        sql`'webhook:' || ${webhookRequestTable.id}::text`,
      ),
    );
    const matches = and(
      eq(webhookRequestTable.triggerId, triggerId),
      options.results === undefined || options.results.length === 0
        ? undefined
        : inArray(triggerRunTable.status, options.results),
    );
    const rows = await database
      .select({ request: webhookRequestTable, run: triggerRunTable })
      .from(webhookRequestTable)
      .leftJoin(triggerRunTable, joined)
      .where(matches)
      .orderBy(
        desc(webhookRequestTable.receivedAt),
        desc(webhookRequestTable.id),
      )
      .limit(options.limit)
      .offset((options.page - 1) * options.limit);
    const [counted] = await database
      .select({ total: count() })
      .from(webhookRequestTable)
      .leftJoin(triggerRunTable, joined)
      .where(matches);
    return {
      entries: rows.map(({ request, run }) => ({
        request: {
          ...request,
          runId: run?.id ?? null,
          runStatus: run?.status ?? null,
        },
        run,
      })),
      total: counted?.total ?? 0,
    };
  }

  async request(
    id: string,
  ): Promise<Result<WebhookRequestWithRun, { type: "REQUEST_NOT_FOUND" }>> {
    const [row] = await this.deps.database
      .select()
      .from(webhookRequestTable)
      .where(eq(webhookRequestTable.id, id));
    if (row === undefined) return err({ type: "REQUEST_NOT_FOUND" });
    const [withRun] = await this.#withRuns([row]);
    return withRun === undefined
      ? err({ type: "REQUEST_NOT_FOUND" })
      : ok(withRun);
  }

  async recover(now = new Date()): Promise<void> {
    const before = new Date(now.getTime() - WEBHOOK_RECOVER_AFTER_MS);
    const rows = await this.deps.database
      .select({ request: webhookRequestTable })
      .from(webhookRequestTable)
      .innerJoin(
        triggerTable,
        eq(triggerTable.id, webhookRequestTable.triggerId),
      )
      .innerJoin(
        webhookTable,
        eq(webhookTable.triggerId, webhookRequestTable.triggerId),
      )
      .leftJoin(
        triggerRunTable,
        and(
          eq(triggerRunTable.triggerId, webhookRequestTable.triggerId),
          eq(
            triggerRunTable.runKey,
            sql`'webhook:' || ${webhookRequestTable.id}::text`,
          ),
        ),
      )
      .where(
        and(
          lt(webhookRequestTable.receivedAt, before),
          or(
            and(
              isNull(triggerRunTable.id),
              or(
                isNotNull(triggerTable.ownerAgentId),
                not(signingKeyMissing(this.deps.database)),
              ),
              sql`octet_length(${webhookRequestTable.body}) = ${webhookRequestTable.bodySize}`,
            ),
            eq(triggerRunTable.status, "pending"),
          ),
        ),
      )
      .orderBy(webhookRequestTable.receivedAt)
      .limit(100);
    for (const { request } of rows) {
      if (this.#inFlight.has(request.id)) continue;
      const trigger = await this.deps.triggers.get(request.triggerId);
      if (trigger.isErr()) continue;
      try {
        await this.#run(
          trigger.value,
          toHandlerRequest(request),
          request.receivedAt,
        );
      } catch (error) {
        if (error instanceof RunRefused) continue;
        this.deps.logger.error(
          { err: error, requestId: request.id },
          "Could not deliver a stored webhook request",
        );
      }
    }
  }

  async #run(trigger: Trigger, request: HandlerRequest, receivedAt: Date) {
    this.#inFlight.add(request.id);
    const fire = (current: Trigger) =>
      this.deps.triggers.fire(
        current,
        { type: "webhook", time: receivedAt.toISOString(), request },
        `webhook:${request.id}`,
      );
    try {
      return await (trigger.integration?.kind === "gitlab"
        ? this.#queued(trigger.id, async () => {
            const current = await this.deps.triggers.get(trigger.id);
            return current.isOk() ? fire(current.value) : undefined;
          })
        : fire(trigger));
    } catch (error) {
      if (error instanceof RunRefused) throw error;
      this.deps.logger.error(
        { err: error, requestId: request.id },
        "A webhook run failed",
      );
      return undefined;
    } finally {
      this.#inFlight.delete(request.id);
    }
  }

  #queued<T>(triggerId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(triggerId) ?? Promise.resolve();
    const run = previous.then(task);
    const settled = run.catch(() => undefined);
    this.#queues.set(triggerId, settled);
    void settled.then(() => {
      if (this.#queues.get(triggerId) === settled)
        this.#queues.delete(triggerId);
    });
    return run;
  }

  async #withRuns(rows: WebhookRequestRow[]): Promise<WebhookRequestWithRun[]> {
    if (rows.length === 0) return [];
    const runs = await this.deps.database
      .select({
        id: triggerRunTable.id,
        runKey: triggerRunTable.runKey,
        status: triggerRunTable.status,
      })
      .from(triggerRunTable)
      .where(
        inArray(
          triggerRunTable.runKey,
          rows.map((row) => `webhook:${row.id}`),
        ),
      );
    return rows.map((row) => {
      const run = runs.find((item) => item.runKey === `webhook:${row.id}`);
      return {
        ...row,
        runId: run?.id ?? null,
        runStatus: run?.status ?? null,
      };
    });
  }
}

export function isNotionVerification(
  trigger: Trigger,
  body: Uint8Array,
): boolean {
  if (trigger.integration?.kind !== "notion") return false;
  try {
    const payload: unknown = JSON.parse(new TextDecoder().decode(body));
    return (
      typeof payload === "object" &&
      payload !== null &&
      "verification_token" in payload
    );
  } catch {
    return false;
  }
}

export function toHandlerRequest(row: WebhookRequestRow): HandlerRequest {
  return {
    id: row.id,
    method: row.method,
    query: row.query,
    headers: row.headers,
    body: new Uint8Array(row.body),
  };
}

export async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<Uint8Array | undefined> {
  if (body === null) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
