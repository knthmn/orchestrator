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
  metricSeriesTable,
  metricSourceTable,
} from "@/server/database/metrics.schema";
import type { ModelSource } from "@/server/metrics/modelUsage";
import { seededAgent, useTestDependencies } from "@/server/testUtils";

import { MetricsRepository } from "./MetricsRepository";
import { MetricsService } from "./MetricsService";
import { ModelUsageService } from "./ModelUsageService";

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
    service: new ModelUsageService(
      deps as unknown as ConstructorParameters<typeof ModelUsageService>[0],
    ),
  };
}

describe("ModelUsageService", () => {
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
    expect(f.statements[1]?.params).toEqual([
      7,
      50,
      JSON.stringify("app.subagent-spawner"),
    ]);
    expect(f.statements[2]?.params).toEqual([7, 80, 7, 80]);
  });
});

describe("ModelUsageService SQL integration", () => {
  const { getContainer, openDatabase } = useTestDependencies();

  it("rolls back with a failed enqueue and counts each result once after a retry and restart", async () => {
    const cradle = getContainer().cradle;
    const agent = await seededAgent(cradle);
    const context = BACKGROUND_CONTEXT;
    const occurredAt = Math.floor((Date.now() - 20_000) / 10_000) * 10_000;
    const message: AssistantMessage = {
      role: "assistant",
      content: [],
      api: "openai-responses",
      provider: "demo",
      model: "default",
      timestamp: occurredAt,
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
    const live = (
      await cradle.durableStorage.open(agent.deskSessionId)
    )._unsafeUnwrap();
    try {
      const id = await live.mintId<EntryId>();
      const entry: EntryRecord = {
        id,
        conversationId: ROOT_CONVERSATION_ID,
        kind: "test",
        data: {},
        model: [{ ...message, timestamp: occurredAt + 1 }, message],
      };
      await commitWrites(
        live,
        [{ type: "conversation", value: { id: ROOT_CONVERSATION_ID } }],
        context,
      );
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
          commitWrites(live, [{ type: "entry", value: entry }], context),
        ).rejects.toThrow("Synthetic metrics enqueue failure");
      } finally {
        failure.mockRestore();
      }
      expect(
        await cradle.database.select().from(metricSourceTable),
      ).toHaveLength(0);
      expect(
        await cradle.database.select().from(durableEntryTable),
      ).toHaveLength(0);
      await commitWrites(live, [{ type: "entry", value: entry }], context);
      const sources = await cradle.database.select().from(metricSourceTable);
      expect(sources.map((source) => source.sourceKey).sort()).toEqual([
        `durable:${live.sessionKey}:${id}:0`,
        `durable:${live.sessionKey}:${id}:1`,
      ]);
      expect(sources.every((source) => source.processedAt === null)).toBe(true);
    } finally {
      await live.close(context);
      await cradle.durableStorage.close();
    }

    const database = openDatabase();
    try {
      const metricsRepository = new MetricsRepository({
        database,
        logger: cradle.logger,
      });
      const metrics = new MetricsService({
        metricsRepository,
        logger: cradle.logger,
      });
      const pending = (
        await metrics.read({
          metric: "tokens_input",
          from: occurredAt,
          to: occurredAt + 10_000,
          groupBy: "total",
          aggregation: "sum",
        })
      )._unsafeUnwrap();
      expect(pending.freshness).toEqual({
        pendingSources: 2,
        oldestPendingAt: new Date(occurredAt),
        provisional: false,
        droppedGaugeSamples: 0,
      });
      metrics.start();
      try {
        await vi.waitFor(
          async () => {
            expect(await metricsRepository.freshness()).toEqual({
              pendingSources: 0,
              oldestPendingAt: null,
            });
          },
          { timeout: 5000 },
        );
      } finally {
        await metrics.stop();
      }
      const series = await database.select().from(metricSeriesTable);
      const buckets = await database.select().from(metricBucketTable);
      for (const [metric, sum] of [
        ["model_calls", 2],
        ["tokens_input", 4],
        ["tokens_output", 0],
      ] as const) {
        const [row] = series.filter((item) => item.metric === metric);
        expect(row?.agentId).toBe(agent.id);
        expect(row?.labels).toEqual({
          connection: "demo",
          model: "default",
          subagent: "",
        });
        const stored = buckets.filter((bucket) => bucket.seriesId === row?.id);
        expect(
          stored
            .map((bucket) => bucket.resolutionSeconds)
            .sort((a, b) => a - b),
        ).toEqual([10, 60, 600, 3600]);
        for (const bucket of stored) {
          expect(bucket.sum).toBe(sum);
          expect(bucket.sampleCount).toBe(2);
        }
      }
    } finally {
      await database.$client.end();
    }
  });
});
