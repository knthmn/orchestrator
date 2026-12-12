import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  type EntryId,
  type EntryRecord,
  ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Transaction } from "@/server/database/database";
import { durableEntryTable } from "@/server/database/durable.schema";
import {
  metricBucketTable,
  metricImportCursorTable,
  metricSeriesTable,
  metricSourceTable,
} from "@/server/database/metrics.schema";
import type { ModelSource } from "@/server/metrics/modelUsage";
import { rootDefaultAgent, useTestDependencies } from "@/server/testUtils";

import { MetricsImportService } from "./MetricsImportService";
import {
  claimDurableSession,
  createDurableSession,
  PostgresDurableStorage,
} from "./PostgresDurableStorage";

const AGENT = "00000000-0000-4000-8000-000000000001";
const dialect = new PgDialect();
const entry = (id = 10, conversationId: number = ROOT_CONVERSATION_ID) => ({
  id,
  conversationId,
  model: [
    {
      role: "assistant",
      timestamp: Date.now(),
      provider: "demo",
      model: "default",
      usage: { input: 2 },
      content: "synthetic private text",
    },
  ],
});

function fixture(results: unknown[][]) {
  const statements: { sql: string; params: unknown[] }[] = [];
  const tx = {
    execute: vi.fn((query: SQL) => {
      statements.push(dialect.sqlToQuery(query));
      return Promise.resolve({ rows: results.shift() ?? [] });
    }),
  };
  const deps = {
    database: {
      execute: vi.fn(() =>
        Promise.resolve({ rows: [{ key: 7, agent_id: AGENT }] }),
      ),
      transaction: vi.fn((run: (value: typeof tx) => Promise<void>) => run(tx)),
    },
    metricsRepository: {
      enqueue: vi.fn((_tx: Transaction, _source: ModelSource) =>
        Promise.resolve(true),
      ),
    },
    logger: { warn: vi.fn() },
  };
  return {
    deps,
    tx,
    statements,
    service: new MetricsImportService(
      deps as unknown as ConstructorParameters<typeof MetricsImportService>[0],
    ),
  };
}

const cursor = (changes = {}) => ({
  through_commit_seq: 0,
  through_entry_id: 0,
  initial_high_water_seq: 20,
  completed_at: null,
  ...changes,
});

describe("MetricsImportService", () => {
  it("enqueues and advances a commit-sequence/id cursor in the same transaction", async () => {
    const f = fixture([
      [{ seq: 20 }],
      [],
      [cursor()],
      [{ id: 10, commit_seq: 20, record: JSON.stringify(entry()) }],
      [],
    ]);
    await f.service.importBatch();
    expect(f.deps.metricsRepository.enqueue).toHaveBeenCalledWith(
      f.tx,
      expect.objectContaining({ sourceKey: "durable:7:10:0" }),
    );
    const scan = f.statements.find((query) =>
      query.sql.includes("ORDER BY commit_seq, id"),
    );
    expect(scan?.sql).toContain("(commit_seq, id) >");
    expect(scan?.params).toContain(100);
    const update = f.statements.at(-1);
    expect(update?.sql).toContain("UPDATE metric_import_cursor");
    expect(update?.params.slice(0, 2)).toEqual([20, 10]);
    expect(
      JSON.stringify(f.deps.metricsRepository.enqueue.mock.calls),
    ).not.toContain("synthetic private text");
  });

  it("reconciles after initial completion up to the new high-water mark", async () => {
    const f = fixture([
      [{ seq: 30 }],
      [],
      [
        cursor({
          through_commit_seq: 20,
          through_entry_id: 50,
          completed_at: new Date(),
        }),
      ],
      [{ id: 10, commit_seq: 30, record: JSON.stringify(entry()) }],
      [],
    ]);
    await f.service.importBatch();
    const scan = f.statements.find((query) =>
      query.sql.includes("ORDER BY commit_seq, id"),
    );
    expect(scan?.params).toEqual([7, 20, 50, 30, 100]);
    expect(f.deps.metricsRepository.enqueue).toHaveBeenCalledTimes(1);
  });

  it("does not advance after enqueue failure and permits a retry", async () => {
    const rows = [{ id: 10, commit_seq: 20, record: JSON.stringify(entry()) }];
    const f = fixture([
      [{ seq: 20 }],
      [],
      [cursor()],
      rows,
      [{ seq: 20 }],
      [],
      [cursor()],
      rows,
      [],
    ]);
    f.deps.metricsRepository.enqueue.mockRejectedValueOnce(
      new Error("unavailable"),
    );
    await expect(f.service.importBatch()).rejects.toThrow("unavailable");
    expect(
      f.statements.some((query) =>
        query.sql.includes("UPDATE metric_import_cursor"),
      ),
    ).toBe(false);
    const before = f.deps.database.transaction.mock.calls.length;
    await f.service.importBatch();
    expect(f.deps.database.transaction.mock.calls.length).toBe(before + 1);
  });

  it("coalesces overlapping batches", async () => {
    const f = fixture([[{ seq: 0 }], [], [cursor()], [], []]);
    await Promise.all([f.service.importBatch(), f.service.importBatch()]);
    expect(f.deps.database.transaction).toHaveBeenCalledTimes(1);
  });

  it("omits the child label when metadata is absent", async () => {
    const f = fixture([[{ id: AGENT }], []]);
    await f.service.enqueueEntry(
      f.tx as unknown as Parameters<typeof f.service.enqueueEntry>[0],
      {
        sessionKey: 7,
        sessionId: "demo",
        entry: entry(10, 50) as unknown as Parameters<
          typeof f.service.enqueueEntry
        >[1]["entry"],
      },
    );
    expect(f.deps.metricsRepository.enqueue.mock.calls[0]?.[0]).toBe(f.tx);
    expect(
      f.deps.metricsRepository.enqueue.mock.calls[0]?.[1].payload
        .observations[0]?.labels,
    ).toEqual({ model: "default", connection: "demo" });
  });

  it("resolves a child name from durable spawner metadata", async () => {
    const f = fixture([
      [{ id: AGENT }],
      [{ id: 80 }],
      [
        {
          kind: "base",
          version: 1,
          content: JSON.stringify({
            conversationId: ROOT_CONVERSATION_ID,
            name: "reviewer",
          }),
        },
      ],
    ]);
    await f.service.enqueueEntry(
      f.tx as unknown as Parameters<typeof f.service.enqueueEntry>[0],
      {
        sessionKey: 7,
        sessionId: "demo",
        entry: entry(10, 50) as unknown as Parameters<
          typeof f.service.enqueueEntry
        >[1]["entry"],
      },
    );
    expect(f.deps.metricsRepository.enqueue.mock.calls[0]?.[0]).toBe(f.tx);
    expect(
      f.deps.metricsRepository.enqueue.mock.calls[0]?.[1].payload
        .observations[0]?.labels,
    ).toEqual({ model: "default", connection: "demo", subagent: "reviewer" });
    expect(f.statements[1]?.params).toContain(
      JSON.stringify("app.subagent-spawner"),
    );
  });

  it("skips malformed records with a content-free diagnostic", async () => {
    const f = fixture([
      [{ seq: 20 }],
      [],
      [cursor()],
      [{ id: 10, commit_seq: 20, record: "private invalid source" }],
      [],
    ]);
    await f.service.importBatch();
    expect(f.deps.logger.warn).toHaveBeenCalledWith(
      { count: 1 },
      "Metrics import skipped invalid records",
    );
    expect(f.deps.metricsRepository.enqueue).not.toHaveBeenCalled();
  });
});

describe("MetricsImportService SQL integration", () => {
  const { getContainer } = useTestDependencies();

  it("deduplicates live callbacks, initial backfill and reconciliation across out-of-order IDs", async () => {
    const cradle = getContainer().cradle;
    const agent = await rootDefaultAgent(cradle);
    const key = await createDurableSession(
      cradle.database,
      agent.deskSessionId,
    );
    const claimed = await claimDurableSession(cradle.database, {
      id: agent.deskSessionId,
      key,
    });
    const historical = PostgresDurableStorage.open(cradle, claimed, {
      retryPolicy: { attempts: 1, initialDelayMs: 0, maxDelayMs: 0 },
    });
    const context = BACKGROUND_CONTEXT;
    const lowId = await historical.mintId<EntryId>();
    const highId = await historical.mintId<EntryId>();
    const message: AssistantMessage = {
      role: "assistant",
      content: [],
      api: "openai-responses",
      provider: "demo",
      model: "default",
      timestamp: Date.now(),
      stopReason: "stop",
      usage: {
        input: 2,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const record = (
      id: EntryId,
      messages: AssistantMessage[],
    ): EntryRecord => ({
      id,
      conversationId: ROOT_CONVERSATION_ID,
      kind: "test",
      data: {},
      model: messages,
    });
    try {
      await commitWrites(
        historical,
        [
          { type: "conversation", value: { id: ROOT_CONVERSATION_ID } },
          { type: "entry", value: record(highId, [message]) },
        ],
        context,
      );
      expect(
        await cradle.database.select().from(metricSourceTable),
      ).toHaveLength(0);
    } finally {
      await historical.close(context);
    }
    const live = (
      await cradle.durableStorage.open(agent.deskSessionId)
    )._unsafeUnwrap();
    try {
      const enqueue = cradle.metricsRepository.enqueue.bind(
        cradle.metricsRepository,
      );
      const failure = vi
        .spyOn(cradle.metricsRepository, "enqueue")
        .mockImplementationOnce(async (tx, source, now) => {
          await enqueue(tx, source, now);
          throw new Error("Synthetic metrics enqueue failure");
        });
      try {
        await expect(
          commitWrites(
            live,
            [{ type: "entry", value: record(lowId, [message, message]) }],
            context,
          ),
        ).rejects.toThrow("Synthetic metrics enqueue failure");
      } finally {
        failure.mockRestore();
      }
      expect(
        await cradle.database.select().from(metricSourceTable),
      ).toHaveLength(0);
      expect(
        await cradle.database.select().from(durableEntryTable),
      ).toHaveLength(1);
      await commitWrites(
        live,
        [{ type: "entry", value: record(lowId, [message, message]) }],
        context,
      );
      expect(
        await cradle.database.select().from(metricSourceTable),
      ).toHaveLength(2);
      await cradle.metricsImport.importBatch();
      const initialSources = await cradle.database
        .select()
        .from(metricSourceTable);
      expect(initialSources.map((source) => source.sourceKey).sort()).toEqual(
        [
          `durable:${key}:${highId}:0`,
          `durable:${key}:${lowId}:0`,
          `durable:${key}:${lowId}:1`,
        ].sort(),
      );
      const cursors = await cradle.database
        .select()
        .from(metricImportCursorTable);
      expect(cursors[0]?.throughEntryId).toBe(lowId);
      expect(cursors[0]?.status).toBe("complete");
      expect(cursors[0]?.completedAt).not.toBeNull();
      const restarted = new MetricsImportService(cradle);
      await restarted.importBatch();
      expect(
        await cradle.database.select().from(metricSourceTable),
      ).toHaveLength(3);
      expect(await cradle.metricsRepository.processBatch()).toBe(3);
      const series = await cradle.database.select().from(metricSeriesTable);
      const inputSeriesId = series.find(
        (item) => item.metric === "tokens_input",
      )?.id;
      const inputBuckets = (
        await cradle.database.select().from(metricBucketTable)
      ).filter((bucket) => bucket.seriesId === inputSeriesId);
      expect(inputBuckets).toHaveLength(4);
      for (const bucket of inputBuckets) {
        expect(bucket.sum).toBe(6);
        expect(bucket.unknownCoverageCount).toBe(3);
        expect(bucket.reportedCount).toBe(0);
      }
    } finally {
      await live.close(context);
      await cradle.durableStorage.close();
    }
  });
});
