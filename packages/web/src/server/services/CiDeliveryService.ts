import {
  and,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";

import type { Cradle } from "@/server/cradle";
import { ciSummaryTable, ciWatchTable } from "@/server/database/ci.schema";
import {
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import {
  CI_QUIET_MS,
  CI_RETRY_MS,
  CI_WAKE_WINDOW_MS,
  CI_WAKES_PER_HOUR,
  type CiRefresh,
  type CiSignal,
  fingerprint,
  parseCiRefresh,
  settled,
  summaryText,
} from "@/server/integrations/ci";
import { callCiRefresh } from "@/server/triggers/handlerSandbox";

type Deps = Pick<
  Cradle,
  | "database"
  | "desks"
  | "agents"
  | "secrets"
  | "integrations"
  | "integrationKinds"
  | "logger"
>;

type Watch = typeof ciWatchTable.$inferSelect;
type Integration = typeof integrationTable.$inferSelect;

const BATCH = 8;
const CONCURRENCY = 4;
const LEASE_MS = 5 * 60_000;
const IDLE_WATCH_MS = 7 * 24 * 60 * 60_000;

export type CiCheck =
  | {
      type: "summary";
      status: "sent" | "limited" | "undelivered" | "duplicate";
    }
  | { type: "retry"; at: Date }
  | { type: "stopped"; reason: string };

export class CiDeliveryService {
  constructor(private readonly deps: Deps) {}

  #accepts(kind: string, objectRef: string): boolean {
    const ci = this.deps.integrationKinds.find(
      (item) => item.kind === kind,
    )?.ci;
    return ci !== undefined && (ci.objectRef?.test(objectRef) ?? true);
  }

  async signal(
    integration: Pick<Integration, "id" | "kind">,
    signals: readonly CiSignal[],
    now = new Date(),
  ): Promise<string[]> {
    const refs = [
      ...new Set(
        signals
          .map((signal) => signal.objectRef)
          .filter((ref) => this.#accepts(integration.kind, ref)),
      ),
    ];
    if (refs.length === 0) return [];
    const owned = await this.deps.database
      .select({ objectRef: integrationObjectTable.objectRef })
      .from(integrationObjectTable)
      .where(
        and(
          eq(integrationObjectTable.integrationId, integration.id),
          inArray(integrationObjectTable.objectRef, refs),
        ),
      );
    const ownedRefs = new Set(owned.map((row) => row.objectRef));
    const accepted: string[] = [];
    for (const signal of signals) {
      if (!ownedRefs.has(signal.objectRef)) continue;
      await this.#arm(
        integration.id,
        signal.objectRef,
        signal.sha,
        now,
        CI_QUIET_MS,
      );
      accepted.push(signal.objectRef);
    }
    return [...new Set(accepted)];
  }

  async watch(
    integration: Pick<Integration, "id" | "kind">,
    objectRefs: readonly string[],
    now = new Date(),
  ): Promise<void> {
    for (const objectRef of new Set(objectRefs)) {
      if (!this.#accepts(integration.kind, objectRef)) continue;
      await this.#arm(integration.id, objectRef, undefined, now, 0);
    }
  }

  async #arm(
    integrationId: string,
    objectRef: string,
    sha: string | undefined,
    now: Date,
    delay: number,
  ): Promise<void> {
    const dueAt = new Date(now.getTime() + delay);
    await this.deps.database
      .insert(ciWatchTable)
      .values({
        integrationId,
        objectRef,
        sha: sha ?? null,
        dueAt,
        checks: 0,
        version: 0,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [ciWatchTable.integrationId, ciWatchTable.objectRef],
        set: {
          sha: sha ?? null,
          dueAt,
          checks: 0,
          version: sql`${ciWatchTable.version} + 1`,
          updatedAt: now,
        },
      });
  }

  async nextDue(): Promise<Date | undefined> {
    const [row] = await this.deps.database
      .select({
        dueAt: sql<Date | null>`min(${ciWatchTable.dueAt})`.mapWith(
          ciWatchTable.dueAt,
        ),
      })
      .from(ciWatchTable)
      .where(isNotNull(ciWatchTable.dueAt));
    return row?.dueAt ?? undefined;
  }

  async tick(now = new Date()): Promise<void> {
    const leased = await this.deps.database
      .update(ciWatchTable)
      .set({ leaseUntil: new Date(now.getTime() + LEASE_MS) })
      .where(
        sql`(${ciWatchTable.integrationId}, ${ciWatchTable.objectRef}) in (
          select ${ciWatchTable.integrationId}, ${ciWatchTable.objectRef} from ${ciWatchTable}
          where ${lte(ciWatchTable.dueAt, now)}
            and ${or(isNull(ciWatchTable.leaseUntil), lt(ciWatchTable.leaseUntil, now))}
          order by ${ciWatchTable.dueAt}
          limit ${BATCH}
          for update skip locked
        )`,
      )
      .returning();
    const queue = [...leased];
    const worker = async () => {
      for (;;) {
        const watch = queue.shift();
        if (watch === undefined) return;
        try {
          await this.check(watch, now);
        } catch (error) {
          this.deps.logger.error(
            { err: error, integrationId: watch.integrationId },
            "A CI status check failed",
          );
          await this.#retry(watch, now);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker),
    );
    await this.deps.database
      .delete(ciWatchTable)
      .where(
        and(
          isNull(ciWatchTable.dueAt),
          lt(ciWatchTable.updatedAt, new Date(now.getTime() - IDLE_WATCH_MS)),
        ),
      );
  }

  async check(watch: Watch, now: Date): Promise<CiCheck> {
    const [integration] = await this.deps.database
      .select()
      .from(integrationTable)
      .where(eq(integrationTable.id, watch.integrationId));
    const kind = this.deps.integrationKinds.find(
      (item) => item.kind === integration?.kind,
    );
    if (integration === undefined || kind?.ci === undefined) {
      await this.#finish(watch, now, { dueAt: null });
      return { type: "stopped", reason: "no integration" };
    }
    const refresh = await this.#refresh(integration, kind.ci.source, watch);
    if (refresh === undefined) return this.#retry(watch, now);
    if (refresh.state !== "open" || !refresh.verified) {
      const reason = refresh.verified ? refresh.state : "unverified";
      await this.#finish(watch, now, { dueAt: null });
      return { type: "stopped", reason };
    }
    const sha = refresh.head;
    if (sha === null) return this.#retry(watch, now);
    const behind =
      watch.sha !== null &&
      watch.sha !== sha &&
      watch.sha !== watch.head &&
      watch.checks < CI_RETRY_MS.length &&
      !(await this.#summarized(
        watch.integrationId,
        watch.objectRef,
        watch.sha,
      ));
    if (behind) return this.#retry(watch, now, sha);
    if (!settled(refresh)) return this.#retry(watch, now, sha);
    const result = await this.#dispatch(
      integration,
      watch.objectRef,
      sha,
      refresh,
      now,
    );
    if (result === "retry") return this.#retry(watch, now, sha);
    await this.#finish(watch, now, { dueAt: null, head: sha, checks: 0 });
    return { type: "summary", status: result };
  }

  async #summarized(
    integrationId: string,
    objectRef: string,
    sha: string,
  ): Promise<boolean> {
    const [row] = await this.deps.database
      .select({ id: ciSummaryTable.id })
      .from(ciSummaryTable)
      .where(
        and(
          eq(ciSummaryTable.integrationId, integrationId),
          eq(ciSummaryTable.objectRef, objectRef),
          eq(ciSummaryTable.sha, sha),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async #refresh(
    integration: Integration,
    source: string,
    watch: Watch,
  ): Promise<CiRefresh | undefined> {
    const credential = await this.deps.integrations.credential(integration);
    if (credential.isErr()) return undefined;
    const outcome = await callCiRefresh(
      source,
      { objectRef: watch.objectRef, sha: watch.sha },
      {
        credential: credential.value.token,
        config: this.deps.integrations.configOf(integration),
      },
      {
        allowedHosts: this.deps.integrations.allowedHosts(integration),
        redact: (text) => this.deps.secrets.redactor.redact(text),
        ...(this.deps.integrations.fetch === undefined
          ? {}
          : { fetch: this.deps.integrations.fetch }),
      },
      parseCiRefresh,
    );
    if (outcome.type === "error") {
      this.deps.logger.warn(
        { integrationId: integration.id, error: outcome.message },
        "A CI status refresh failed",
      );
      return undefined;
    }
    return outcome.value;
  }

  async #retry(
    watch: Watch,
    now: Date,
    reported?: string | null,
  ): Promise<CiCheck> {
    const head = reported ?? undefined;
    const delay = CI_RETRY_MS[watch.checks];
    if (delay === undefined) {
      await this.#finish(watch, now, {
        dueAt: null,
        ...(head === undefined ? {} : { head }),
      });
      return { type: "stopped", reason: "retries used" };
    }
    const at = new Date(now.getTime() + delay);
    await this.#finish(watch, now, {
      dueAt: at,
      checks: watch.checks + 1,
      ...(head === undefined ? {} : { head }),
    });
    return { type: "retry", at };
  }

  async #finish(
    watch: Watch,
    now: Date,
    change: { dueAt: Date | null; head?: string; checks?: number },
  ): Promise<void> {
    const key = and(
      eq(ciWatchTable.integrationId, watch.integrationId),
      eq(ciWatchTable.objectRef, watch.objectRef),
    );
    const [updated] = await this.deps.database
      .update(ciWatchTable)
      .set({
        dueAt: change.dueAt,
        leaseUntil: null,
        updatedAt: now,
        ...(change.head === undefined ? {} : { head: change.head }),
        ...(change.dueAt === null
          ? { sha: null }
          : change.head === undefined
            ? {}
            : {
                sha: sql`case when ${ciWatchTable.sha} = ${change.head} then null else ${ciWatchTable.sha} end`,
              }),
        ...(change.checks === undefined ? {} : { checks: change.checks }),
      })
      .where(and(key, eq(ciWatchTable.version, watch.version)))
      .returning({ objectRef: ciWatchTable.objectRef });
    if (updated === undefined) {
      await this.deps.database
        .update(ciWatchTable)
        .set({ leaseUntil: null })
        .where(key);
    } else if (change.dueAt === null) {
      await this.deps.database
        .update(ciSummaryTable)
        .set({ status: "undelivered" })
        .where(
          and(
            eq(ciSummaryTable.integrationId, watch.integrationId),
            eq(ciSummaryTable.objectRef, watch.objectRef),
            eq(ciSummaryTable.status, "sending"),
          ),
        );
    }
  }

  async #dispatch(
    integration: Integration,
    objectRef: string,
    sha: string,
    refresh: CiRefresh,
    now: Date,
  ): Promise<"sent" | "limited" | "undelivered" | "duplicate" | "retry"> {
    const print = fingerprint(refresh);
    const text = this.deps.secrets.redactor.redact(
      summaryText(objectRef, sha, refresh),
    );
    const owner = await this.#activeOwner(integration.id, objectRef);
    const summary = await this.deps.database.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`ci:${integration.id}:${objectRef}`}))`,
      );
      const same = and(
        eq(ciSummaryTable.integrationId, integration.id),
        eq(ciSummaryTable.objectRef, objectRef),
        eq(ciSummaryTable.sha, sha),
      );
      const [existing] = await tx
        .select()
        .from(ciSummaryTable)
        .where(and(same, eq(ciSummaryTable.fingerprint, print)));
      if (existing?.status === "sending") return existing;
      if (
        existing !== undefined &&
        (existing.status === "limited" ||
          owner === undefined ||
          (existing.status === "sent" && existing.agentId === owner))
      ) {
        return { ...existing, status: "duplicate" as const };
      }
      const [{ count } = { count: 0 }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(ciSummaryTable)
        .where(
          and(
            same,
            inArray(ciSummaryTable.status, ["sending", "sent"]),
            ...(existing === undefined
              ? []
              : [ne(ciSummaryTable.id, existing.id)]),
            gt(
              ciSummaryTable.createdAt,
              new Date(now.getTime() - CI_WAKE_WINDOW_MS),
            ),
          ),
        );
      const status =
        owner === undefined
          ? ("undelivered" as const)
          : count >= CI_WAKES_PER_HOUR
            ? ("limited" as const)
            : ("sending" as const);
      const [row] =
        existing === undefined
          ? await tx
              .insert(ciSummaryTable)
              .values({
                integrationId: integration.id,
                objectRef,
                sha,
                fingerprint: print,
                status,
                runs: refresh.runs,
                text,
                createdAt: now,
              })
              .returning()
          : await tx
              .update(ciSummaryTable)
              .set({ status, createdAt: now })
              .where(eq(ciSummaryTable.id, existing.id))
              .returning();
      if (row === undefined) throw new Error("A CI summary was not stored");
      return row;
    });
    if (summary.status !== "sending") return summary.status;
    if (owner === undefined) return "undelivered";
    const sent = await this.deps.desks.send(owner, {
      content: summary.text,
      requestId: `ci:${summary.id}`,
      from: {
        type: "status",
        integrationId: integration.id,
        kind: integration.kind,
        objectRef,
        sha,
      },
    });
    if (sent.isErr()) {
      if (
        sent.error.type === "AGENT_ARCHIVED" ||
        sent.error.type === "AGENT_NOT_FOUND"
      ) {
        await this.#mark(summary.id, "undelivered", null);
        return "undelivered";
      }
      return "retry";
    }
    await this.#mark(summary.id, "sent", owner);
    return "sent";
  }

  async #activeOwner(
    integrationId: string,
    objectRef: string,
  ): Promise<string | undefined> {
    const owner = await this.deps.integrations.owner(integrationId, objectRef);
    if (owner === undefined) return undefined;
    const usable = await this.deps.integrations.nativeAgentIds(integrationId);
    if (!usable.has(owner.agentId)) return undefined;
    const agent = await this.deps.agents.get(owner.agentId);
    return agent.isOk() && agent.value.archivedAt === null
      ? owner.agentId
      : undefined;
  }

  async #mark(
    id: string,
    status: "sent" | "undelivered",
    agentId: string | null,
  ): Promise<void> {
    await this.deps.database
      .update(ciSummaryTable)
      .set({ status, agentId })
      .where(eq(ciSummaryTable.id, id));
  }
}
