import { apply, type Op } from "@earendil-works/chord/delta";
import type { JsonValue } from "@earendil-works/chord/json";
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { sql } from "drizzle-orm";

import type { Cradle } from "@/server/cradle";
import type { Transaction } from "@/server/database/database";
import { extractModelUsage, objectValue } from "@/server/metrics/modelUsage";
import type { DurableEntryAppend } from "@/server/services/PostgresDurableStorage";

type Deps = Pick<Cradle, "metricsRepository" | "logger">;

export class ModelUsageService {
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
    const { sessionKey, entry } = source;
    const subagent =
      entry.conversationId === ROOT_CONVERSATION_ID
        ? ""
        : await this.subagentName(tx, sessionKey, entry.conversationId);
    const skipped: Record<string, number> = {};
    const sources = extractModelUsage(
      entry,
      { sessionKey, entryId: entry.id, agentId, subagent },
      Date.now(),
      (reason) => {
        skipped[reason] = (skipped[reason] ?? 0) + 1;
      },
    );
    for (const [code, count] of Object.entries(skipped)) {
      this.deps.logger.warn({ code, count }, "Metrics model result skipped");
    }
    for (const modelSource of sources) {
      await this.deps.metricsRepository.enqueue(tx, modelSource);
    }
  };

  private async subagentName(
    tx: Transaction,
    sessionKey: number,
    conversationId: number,
  ): Promise<string | undefined> {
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
