import { apply, type Op } from "@earendil-works/chord/delta";
import type { JsonValue } from "@earendil-works/chord/json";
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { sql } from "drizzle-orm";

import type { Cradle } from "@/server/cradle";
import type { Transaction } from "@/server/database/database";
import { extractModelUsage, objectValue } from "@/server/metrics/modelUsage";
import type { MetricsRepository } from "@/server/services/MetricsRepository";
import type { DurableEntryAppend } from "@/server/services/PostgresDurableStorage";

type Deps = Pick<Cradle, "database" | "logger"> & {
  metricsRepository: MetricsRepository;
};
type CursorRow = {
  through_commit_seq: number;
  through_entry_id: number;
  initial_high_water_seq: number;
  completed_at: Date | null;
};

const IMPORT_VERSION = 1;
const PAGE_SIZE = 100;

export class MetricsImportService {
  private lastSessionKey = 0;
  private importing: Promise<void> | undefined;

  constructor(private readonly deps: Deps) {}

  readonly enqueueEntry: DurableEntryAppend = async (tx, source) => {
    if (
      !(source.entry.model ?? []).some(
        (message) => message.role === "assistant",
      )
    )
      return;
    const owner = await tx.execute<{ id: string }>(sql`
      SELECT id FROM agent WHERE desk_session_id = ${source.sessionId} LIMIT 1
    `);
    const agentId = owner.rows[0]?.id;
    if (agentId === undefined) {
      this.deps.logger.warn(
        { code: "missing_attribution", count: 1 },
        "Metrics model result skipped",
      );
      return;
    }
    await this.enqueueAttributedEntry(
      tx,
      source.sessionKey,
      source.entry.id,
      source.entry,
      agentId,
    );
  };

  importBatch(): Promise<void> {
    this.importing ??= this.importPage().finally(() => {
      this.importing = undefined;
    });
    return this.importing;
  }

  private async importPage(): Promise<void> {
    const session = await this.deps.database.execute<{
      key: number;
      agent_id: string;
    }>(sql`
      SELECT d.key, a.id AS agent_id FROM durable_session d
      JOIN agent a ON a.desk_session_id = d.id
      ORDER BY CASE WHEN d.key > ${this.lastSessionKey} THEN 0 ELSE 1 END, d.key
      LIMIT 1
    `);
    const selected = session.rows[0];
    if (selected === undefined) return;
    await this.deps.database.transaction(async (tx) => {
      const highWater = await tx.execute<{ seq: number }>(sql`
        SELECT COALESCE(MAX(commit_seq), 0)::float8 AS seq FROM durable_entry
        WHERE session_key = ${selected.key}
      `);
      const currentHighWater = highWater.rows[0]?.seq ?? 0;
      await tx.execute(sql`
        INSERT INTO metric_import_cursor
          (import_version, durable_session_key, through_commit_seq, through_entry_id, initial_high_water_seq, status, error_code)
        VALUES (${IMPORT_VERSION}, ${selected.key}, 0, 0, ${currentHighWater}, 'running', NULL)
        ON CONFLICT DO NOTHING
      `);
      const cursors = await tx.execute<CursorRow>(sql`
        SELECT through_commit_seq::float8, through_entry_id::float8,
          initial_high_water_seq::float8, completed_at
        FROM metric_import_cursor
        WHERE import_version = ${IMPORT_VERSION} AND durable_session_key = ${selected.key}
        FOR UPDATE
      `);
      const cursor = cursors.rows[0];
      if (cursor === undefined)
        throw new Error("Metrics import cursor unavailable");
      const ceiling =
        cursor.completed_at === null
          ? cursor.initial_high_water_seq
          : currentHighWater;
      const entries = await tx.execute<{
        id: number;
        commit_seq: number;
        record: string;
      }>(sql`
        SELECT id::float8, commit_seq::float8, record FROM durable_entry
        WHERE session_key = ${selected.key}
          AND (commit_seq, id) > (${cursor.through_commit_seq}, ${cursor.through_entry_id})
          AND commit_seq <= ${ceiling}
        ORDER BY commit_seq, id LIMIT ${PAGE_SIZE}
      `);
      let invalidRecords = 0;
      for (const row of entries.rows) {
        let entry: unknown;
        try {
          entry = JSON.parse(row.record);
        } catch {
          invalidRecords++;
          continue;
        }
        await this.enqueueAttributedEntry(
          tx,
          selected.key,
          row.id,
          entry,
          selected.agent_id,
        );
      }
      const last = entries.rows.at(-1);
      const complete = entries.rows.length < PAGE_SIZE;
      await tx.execute(sql`
        UPDATE metric_import_cursor
        SET through_commit_seq = ${last?.commit_seq ?? cursor.through_commit_seq},
          through_entry_id = ${last?.id ?? cursor.through_entry_id},
          completed_at = CASE WHEN ${complete} THEN COALESCE(completed_at, CURRENT_TIMESTAMP) ELSE completed_at END,
          status = CASE WHEN ${complete} THEN 'complete' ELSE 'running' END
        WHERE import_version = ${IMPORT_VERSION} AND durable_session_key = ${selected.key}
      `);
      if (invalidRecords > 0)
        this.deps.logger.warn(
          { count: invalidRecords },
          "Metrics import skipped invalid records",
        );
    });
    this.lastSessionKey = selected.key;
  }

  private async enqueueAttributedEntry(
    tx: Transaction,
    sessionKey: number,
    entryId: number,
    entry: unknown,
    agentId: string,
  ): Promise<void> {
    const record = objectValue(entry);
    const messages = record?.["model"];
    if (
      !Array.isArray(messages) ||
      !messages.some(
        (message: unknown) => objectValue(message)?.["role"] === "assistant",
      )
    )
      return;
    const conversationId = record?.["conversationId"];
    const subagent =
      conversationId === ROOT_CONVERSATION_ID
        ? ""
        : await this.subagentName(tx, sessionKey, conversationId);
    const skipped: Record<string, number> = {};
    const sources = extractModelUsage(
      entry,
      { sessionKey, entryId, agentId, subagent },
      Date.now(),
      (reason) => {
        skipped[reason] = (skipped[reason] ?? 0) + 1;
      },
    );
    for (const [code, count] of Object.entries(skipped)) {
      this.deps.logger.warn({ code, count }, "Metrics model result skipped");
    }
    for (const source of sources) {
      await this.deps.metricsRepository.enqueue(tx, source);
    }
  }

  private async subagentName(
    tx: Transaction,
    sessionKey: number,
    conversationId: unknown,
  ): Promise<string | undefined> {
    if (
      typeof conversationId !== "number" ||
      !Number.isSafeInteger(conversationId)
    )
      return undefined;
    const documents = await tx.execute<{ id: number }>(sql`
      SELECT id::float8 FROM durable_document
      WHERE session_key = ${sessionKey} AND scope_kind = 'conversation'
        AND owner_id = ${conversationId} AND kind = ${JSON.stringify("app.subagent-spawner")}
        AND retired_seq IS NULL
      ORDER BY created_seq DESC LIMIT 1
    `);
    const id = documents.rows[0]?.id;
    if (id === undefined) return undefined;
    const revisions = await tx.execute<{
      kind: string;
      version: number;
      content: string;
    }>(sql`
      SELECT kind, version, content FROM durable_document_revision
      WHERE session_key = ${sessionKey} AND document_id = ${id}
        AND seq >= (SELECT MAX(seq) FROM durable_document_revision
          WHERE session_key = ${sessionKey} AND document_id = ${id} AND kind = 'base')
      ORDER BY seq LIMIT 1001
    `);
    if (revisions.rows.length > 1000) return undefined;
    let value: JsonValue | undefined;
    let version: number | undefined;
    try {
      for (const revision of revisions.rows) {
        if (revision.kind === "base") {
          value = JSON.parse(revision.content) as JsonValue;
          version = revision.version;
        } else if (
          revision.kind === "delta" &&
          version === revision.version &&
          value !== undefined
        ) {
          value = apply(value, JSON.parse(revision.content) as Op[]);
        } else {
          return undefined;
        }
      }
    } catch {
      return undefined;
    }
    const name = objectValue(value)?.["name"];
    return typeof name === "string" &&
      name.length > 0 &&
      new TextEncoder().encode(name).byteLength <= 256 &&
      !name.includes("\u0000")
      ? name
      : undefined;
  }
}
