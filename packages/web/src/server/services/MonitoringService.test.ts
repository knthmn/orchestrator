import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vite-plus/test";

import { MonitoringPlansDto } from "@/definitions/monitoring.defn";
import { agentTable } from "@/server/database/agent.schema";
import { metricSeriesTable } from "@/server/database/metrics.schema";
import { modelConnectionTable } from "@/server/database/models.schema";
import { monitoringRouter } from "@/server/endpoints/monitoring.router";
import { extractModelUsage } from "@/server/metrics/modelUsage";
import { useTestDependencies } from "@/server/testUtils";

import {
  emptyBands,
  groupTags,
  monitoringStep,
  peakOf,
  visibleCount,
} from "./MonitoringService";

const person = { kind: "person" as const, id: "user-1", name: "Ann" };

describe("Monitoring reads", () => {
  const { getContainer } = useTestDependencies();
  it("requires a signed-in person", async () => {
    await expect(
      call(
        monitoringRouter.read,
        { metric: "host_swap_bytes", range: "24h", group: "all" },
        { context: { cradle: getContainer().cradle, headers: new Headers() } },
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("sums per-machine averages, includes archived agents in selected scopes, and never multiplies host samples", async () => {
    const { scopes, database, monitoring, metrics } = getContainer().cradle;
    const root = await scopes.first();
    const firstScope = (
      await scopes.create({ name: "Example" }, person)
    )._unsafeUnwrap();
    const secondScope = (
      await scopes.create({ name: "Nested" }, person)
    )._unsafeUnwrap();
    const now = Date.now();
    const at = Math.floor((now - 30000) / 10000) * 10000;
    for (const [scopeId, values] of [
      [firstScope.id, [10, 30]],
      [secondScope.id, [50]],
      [root.id, [100]],
    ] as const) {
      const id = randomUUID();
      await database.insert(agentTable).values({
        id,
        scopeId,
        address: id.slice(0, 6),
        name: id,
        role: "",
        instructions: "",
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        deskSessionId: id,
        archivedAt: new Date(now),
      });
      for (const [index, value] of values.entries())
        metrics.recordGauge({
          metric: "machine_cpu_percent",
          agentId: id,
          at: at + index,
          value,
          sourceKey: `${id}:${index}`,
          labels: {},
        });
    }
    metrics.recordGauge({
      metric: "host_swap_bytes",
      at,
      value: 12,
      sourceKey: "host:sample",
      labels: {},
    });
    const params = {
      range: { from: at - 10000, to: now },
      stepSeconds: 10,
      scopeIds: [firstScope.id, secondScope.id] as string[],
    } as const;
    const all = (
      await monitoring.read(
        { ...params, metric: "machine_cpu_percent", group: "model" },
        now,
      )
    )._unsafeUnwrap();
    expect(all.series[0]?.points.find((p) => p.at === at)?.value).toBeCloseTo(
      0.7,
    );
    const scoped = (
      await monitoring.read(
        { ...params, metric: "machine_cpu_percent", group: "scope" },
        now,
      )
    )._unsafeUnwrap();
    expect(scoped.series.map((s) => s.name).sort()).toEqual([
      "Example",
      "Nested",
    ]);
    const host = (
      await monitoring.read(
        { ...params, metric: "host_swap_bytes", group: "scope" },
        now,
      )
    )._unsafeUnwrap();
    expect(host.system).toBe(true);
    expect(host.series[0]?.points.find((p) => p.at === at)?.value).toBe(12);
    const thirdScope = (
      await scopes.create({ name: "Sibling" }, person)
    )._unsafeUnwrap();
    const thirdScopeAgent = randomUUID();
    await database.insert(agentTable).values({
      id: thirdScopeAgent,
      scopeId: thirdScope.id,
      address: thirdScopeAgent.slice(0, 6),
      name: thirdScopeAgent,
      role: "",
      instructions: "",
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      deskSessionId: thirdScopeAgent,
    });
    metrics.recordGauge({
      metric: "machine_cpu_percent",
      agentId: thirdScopeAgent,
      at,
      value: 7,
      sourceKey: `${thirdScopeAgent}:0`,
      labels: {},
    });
    const both = (
      await monitoring.read(
        {
          ...params,
          scopeIds: [secondScope.id, thirdScope.id],
          metric: "machine_cpu_percent",
          group: "scope",
        },
        now,
      )
    )._unsafeUnwrap();
    expect(both.series.map((s) => s.name).sort()).toEqual([
      "Nested",
      "Sibling",
    ]);
    const agents = (
      await database
        .select({ id: agentTable.id })
        .from(agentTable)
        .where(eq(agentTable.scopeId, secondScope.id))
    ).map((row) => row.id);
    const picked = (
      await monitoring.read(
        {
          range: params.range,
          stepSeconds: 10,
          agentIds: [...agents, thirdScopeAgent],
          metric: "machine_cpu_percent",
          group: "all",
        },
        now,
      )
    )._unsafeUnwrap();
    expect(
      picked.series[0]?.points.find((p) => p.at === at)?.value,
    ).toBeCloseTo(0.57);
  });
  it("returns one series per selected agent, keyed by agent ID, beyond the group limit", async () => {
    const { scopes, database, monitoring, metrics } = getContainer().cradle;
    const root = await scopes.first();
    const now = Date.now();
    const at = Math.floor((now - 30000) / 10000) * 10000;
    const ids = Array.from({ length: 10 }, () => randomUUID());
    for (const [index, id] of ids.entries()) {
      await database.insert(agentTable).values({
        id,
        scopeId: root.id,
        address: id.slice(0, 6),
        name: id,
        role: "",
        instructions: "",
        poolId: await getContainer().cradle.modelPools.defaultPoolId(),
        deskSessionId: id,
      });
      metrics.recordGauge({
        metric: "machine_cpu_percent",
        agentId: id,
        at,
        value: index * 10,
        sourceKey: `${id}:0`,
        labels: {},
      });
    }
    const read = (
      await monitoring.read(
        {
          range: { from: at - 10000, to: now },
          stepSeconds: 10,
          agentIds: ids,
          metric: "machine_cpu_percent",
          group: "agent",
        },
        now,
      )
    )._unsafeUnwrap();
    expect(read.series.map((series) => series.key).sort()).toEqual(
      [...ids].sort(),
    );
    expect(read.series.every((series) => series.kind === "agent")).toBe(true);
    const last = read.series.find((series) => series.key === ids[9]);
    expect(last?.points.find((p) => p.at === at)?.value).toBeCloseTo(0.9);
    const unbounded = await monitoring.read(
      {
        range: { from: at - 10000, to: now },
        stepSeconds: 10,
        metric: "machine_cpu_percent",
        group: "agent",
      },
      now,
    );
    expect(unbounded._unsafeUnwrapErr()).toEqual({
      type: "INVALID_METRIC_QUERY",
    });
  });

  it("regroups an archived agent's past readings under its current tags", async () => {
    const { database, scopes, modelPools, metrics, monitoring } =
      getContainer().cradle;
    const id = randomUUID();
    const scope = (
      await scopes.create(
        {
          name: "Archive fixture",
        },
        person,
      )
    )._unsafeUnwrap();
    const now = Date.now();
    const at = now - 20000;
    await database.insert(agentTable).values({
      id,
      address: id,
      name: id,
      role: "",
      instructions: "",
      deskSessionId: id,
      scopeId: scope.id,
      poolId: await modelPools.defaultPoolId(),
      archivedAt: new Date(now),
      tags: ["batch", "review"],
    });
    metrics.recordGauge({
      metric: "machine_memory_bytes",
      agentId: id,
      labels: {},
      at,
      value: 7,
      sourceKey: id,
    });
    const query = {
      range: { from: at - 20000, to: now },
      stepSeconds: 10,
      metric: "machine_memory_bytes",
      group: "tag",
      scopeIds: [scope.id] as string[],
    } as const;
    const read = async () =>
      (await monitoring.read(query, now))._unsafeUnwrap();
    const before = await read();
    expect(before.series.map((s) => s.name).sort()).toEqual([
      "batch",
      "review",
    ]);
    expect(before.overall?.find((p) => p.value !== null)?.value).toBe(7);
    await database
      .update(agentTable)
      .set({ tags: ["research"] })
      .where(eq(agentTable.id, id));
    const after = await read();
    expect(after.series.map((s) => s.name)).toEqual(["research"]);
    expect(after.series[0]?.points.find((p) => p.value !== null)?.value).toBe(
      7,
    );
  });
  it("keeps missing, unknown and observed counter coverage at the actual elapsed rate", async () => {
    const { database, scopes, monitoring, metricsRepository } =
      getContainer().cradle;
    const scope = await scopes.first();
    const id = randomUUID();
    await database.insert(agentTable).values({
      id,
      scopeId: scope.id,
      address: id.slice(0, 6),
      name: id,
      role: "",
      instructions: "",
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      deskSessionId: id,
    });
    const start = Math.floor((Date.now() - 10000) / 10000) * 10000;
    const now = start + 5000;
    for (const [model, coverage, value] of [
      ["one", "unknown", 10],
      ["one", "missing", undefined],
      ["one", "reported", 0],
      ["two", "missing", undefined],
    ] as const) {
      const sourceKey = `${model}:${coverage}`;
      const at = start + 100;
      await database.transaction((tx) =>
        metricsRepository.enqueue(
          tx,
          {
            at,
            sourceKey,
            kind: "model_result",
            payload: {
              version: 1,
              observations: [
                {
                  metric: "tokens_output",
                  at,
                  sourceKey,
                  agentId: id,
                  labels: { model },
                  coverage,
                  ...(value === undefined ? {} : { value }),
                },
              ],
            },
          },
          now,
        ),
      );
    }
    await metricsRepository.processBatch();
    const data = (
      await monitoring.read(
        {
          metric: "tokens_output",
          range: { from: start + 1, to: now },
          stepSeconds: 10,
          group: "model",
          agentIds: [id],
        },
        now,
      )
    )._unsafeUnwrap();
    expect(data.series.find((s) => s.name === "one")?.points[0]).toMatchObject({
      amount: 10,
      value: 7200,
      reportedCount: 1,
      missingCount: 1,
      unknownCoverageCount: 1,
      partial: true,
    });
    expect(data.series.find((s) => s.name === "two")?.points[0]).toMatchObject({
      amount: null,
      value: null,
      missingCount: 1,
    });
    expect(data.effectiveFrom).toBe(start);
  });
  it("leaves missing usage between idle intervals without marking it as downtime", async () => {
    const {
      database,
      scopes,
      monitoring,
      metricsRepository,
      metrics,
      modelPools,
    } = getContainer().cradle;
    const id = randomUUID();
    await database.insert(agentTable).values({
      id,
      scopeId: (await scopes.first()).id,
      address: id.slice(0, 6),
      name: id,
      role: "",
      instructions: "",
      poolId: await modelPools.defaultPoolId(),
      deskSessionId: id,
      tags: ["build", "review"],
    });
    const now = Math.floor(Date.now() / 10000) * 10000 - 600000;
    const start = now - 30000;
    const sources = extractModelUsage(
      {
        model: [
          { role: "assistant", timestamp: start + 11000, usage: { input: 0 } },
        ],
      },
      { agentId: id, sessionKey: 1, entryId: 1, subagent: undefined },
      now,
    );
    for (const source of sources) {
      await database.transaction((tx) =>
        metricsRepository.enqueue(tx, source, now),
      );
    }
    await metricsRepository.processBatch();
    const query = {
      metric: "tokens_output",
      range: { from: start, to: now },
      stepSeconds: 10,
      group: "all",
      agentIds: [id] as string[],
    } as const;
    const unrecorded = (await monitoring.read(query, now))._unsafeUnwrap();
    expect(unrecorded.bands).toEqual([
      { kind: "not_recorded", from: start, to: start + 10000 },
      { kind: "not_recorded", from: start + 20000, to: now },
    ]);
    const idleModel = {
      ...query,
      range: { from: start, to: start + 10000 },
      group: "model",
    } as const;
    expect(
      (await monitoring.read(idleModel, now))._unsafeUnwrap().series,
    ).toEqual([]);
    for (const at of [start, start + 10000, start + 20000])
      metrics.recordGauge({
        metric: "running_machines",
        labels: {},
        at,
        value: 0,
        sourceKey: `sample:${at}`,
      });
    expect(
      (await monitoring.read(idleModel, now))._unsafeUnwrap().series,
    ).toMatchObject([
      {
        kind: "total",
        points: [{ value: 0, amount: null, reportedCount: 0, missingCount: 0 }],
      },
    ]);
    for (const metric of ["tokens_output", "cost_usd"] as const) {
      const data = (
        await monitoring.read({ ...query, metric }, now)
      )._unsafeUnwrap();
      expect(data.bands).toEqual([]);
      expect(data.series[0]?.points).toMatchObject([
        { value: 0, amount: null, missingCount: 0 },
        { value: null, amount: null, missingCount: 1 },
        { value: 0, amount: null, missingCount: 0 },
      ]);
    }
    const tags = (
      await monitoring.read({ ...query, group: "tag" }, now)
    )._unsafeUnwrap();
    expect(tags.series).toHaveLength(2);
    expect(tags.overall?.[1]).toMatchObject({
      value: null,
      amount: null,
      missingCount: 1,
    });
    const input = (
      await monitoring.read({ ...query, metric: "tokens_input" }, now)
    )._unsafeUnwrap();
    expect(input.series[0]?.points[1]).toMatchObject({
      value: 0,
      amount: 0,
      unknownCoverageCount: 1,
    });
  });
  it("filters by tag and kind, groups by kind and sums cached input", async () => {
    const { database, scopes, modelPools, metricsRepository, monitoring } =
      getContainer().cradle;
    const scope = (
      await scopes.create(
        {
          name: "Kind fixture",
        },
        person,
      )
    )._unsafeUnwrap();
    const start = Math.floor((Date.now() - 10000) / 10000) * 10000;
    const now = start + 5000;
    const agents = [
      { kind: "build", tags: ["etl"], input: 100, read: 300, write: 100 },
      { kind: "review", tags: ["etl"], input: 50, read: 0, write: 0 },
      { kind: "build", tags: ["docs"], input: 7, read: 0, write: 0 },
    ] as const;
    for (const [index, agent] of agents.entries()) {
      const id = randomUUID();
      await database.insert(agentTable).values({
        id,
        address: id.slice(0, 6),
        name: `kind-${index}`,
        role: "",
        kind: agent.kind,
        tags: [...agent.tags],
        instructions: "",
        deskSessionId: id,
        scopeId: scope.id,
        poolId: await modelPools.defaultPoolId(),
      });
      const at = start + 100;
      await database.transaction((tx) =>
        metricsRepository.enqueue(
          tx,
          {
            at,
            sourceKey: `kind:${id}`,
            kind: "model_result",
            payload: {
              version: 1,
              observations: (
                [
                  ["tokens_input", agent.input],
                  ["tokens_cache_read", agent.read],
                  ["tokens_cache_write", agent.write],
                ] as const
              ).map(([metric, value]) => ({
                metric,
                at,
                sourceKey: `kind:${id}`,
                agentId: id,
                labels: {},
                coverage: "reported" as const,
                value,
              })),
            },
          },
          now,
        ),
      );
    }
    await metricsRepository.processBatch();
    const data = (
      await monitoring.read(
        {
          metric: "tokens_input",
          range: { from: start + 1, to: now },
          stepSeconds: 10,
          group: "kind",
          scopeIds: [scope.id],
          tags: ["etl"],
          kinds: ["build", "review"],
        },
        now,
      )
    )._unsafeUnwrap();
    expect(
      Object.fromEntries(
        data.series.map((s) => [s.name, s.points[0]?.amount ?? null]),
      ),
    ).toEqual({ build: 500, review: 50 });
    expect(data.cachedShare).toBeCloseTo(300 / 550);
    expect(
      data.series.find((s) => s.name === "build")?.points[0],
    ).toMatchObject({ reportedCount: 1 });
  });
  it("marks unrecorded time and fills recorded silence with zero", async () => {
    const { monitoring, metrics, database, scopes } = getContainer().cradle;
    const scope = (
      await scopes.create(
        {
          name: "Bands fixture",
        },
        person,
      )
    )._unsafeUnwrap();
    const id = randomUUID();
    await database.insert(agentTable).values({
      id,
      scopeId: scope.id,
      address: id.slice(0, 6),
      name: id,
      role: "",
      instructions: "",
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      deskSessionId: id,
    });
    const now = Math.floor(Date.now() / 10000) * 10000 - 1;
    const start = now - 60000 + 1;
    for (let i = 0; i < 6; i++) {
      if (i === 2 || i === 3) continue;
      metrics.recordGauge({
        metric: "running_machines",
        labels: {},
        at: start + i * 10000,
        value: 1,
        sourceKey: `bands:heartbeat:${id}:${i}`,
      });
      if (i < 2)
        metrics.recordGauge({
          metric: "machine_memory_bytes",
          agentId: id,
          labels: {},
          at: start + i * 10000,
          value: 100 + i,
          sourceKey: `bands:mem:${id}:${i}`,
        });
    }
    const data = (
      await monitoring.read(
        {
          metric: "machine_memory_bytes",
          group: "all",
          agentIds: [id],
          range: { from: start, to: now },
          stepSeconds: 10,
        },
        now,
      )
    )._unsafeUnwrap();
    expect(data.bands.map((b) => b.kind)).toEqual(["not_recorded", "off"]);
    expect(data.series[0]?.points.map((p) => p.value)).toEqual([
      100,
      101,
      null,
      null,
      0,
      0,
    ]);
  });
  it("reads agents beyond a single History ID batch without dropping later values", async () => {
    const { database, metrics, monitoring, scopes } = getContainer().cradle;
    const scope = (
      await scopes.create({ name: "Batch fixture" }, person)
    )._unsafeUnwrap();
    const poolId = await getContainer().cradle.modelPools.defaultPoolId();
    const agents = Array.from({ length: 1001 }, () => {
      const id = randomUUID();
      return {
        id,
        scopeId: scope.id,
        address: id,
        name: id,
        role: "",
        instructions: "",
        poolId,
        deskSessionId: id,
      };
    });
    await database.insert(agentTable).values(agents);
    const now = Date.now();
    const at = now - 5000;
    for (const row of [agents[0], agents.at(-1)])
      if (row)
        metrics.recordGauge({
          metric: "machine_memory_bytes",
          labels: {},
          at,
          agentId: row.id,
          value: 10,
          sourceKey: `batch:${row.id}`,
        });
    const data = (
      await monitoring.read(
        {
          metric: "machine_memory_bytes",
          group: "all",
          range: { from: now - 8000, to: now },
          scopeIds: [scope.id],
        },
        now,
      )
    )._unsafeUnwrap();
    expect(
      data.series.flatMap((s) =>
        s.points.filter((p) => p.value).map((p) => p.value),
      ),
    ).toEqual([20]);
  });
  it("splits a high-cardinality agent without counting shared edge buckets twice", async () => {
    const { scopes, database, metrics, monitoring } = getContainer().cradle;
    const root = await scopes.first();
    const id = randomUUID();
    await database.insert(agentTable).values({
      id,
      scopeId: root.id,
      address: id,
      name: id,
      role: "",
      instructions: "",
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      deskSessionId: id,
    });
    await database.insert(metricSeriesTable).values(
      Array.from({ length: 101 }, (_, i) => ({
        metric: "model_calls" as const,
        kind: "counter" as const,
        agentId: id,
        labels: { model: "fixture", subagent: String(i) },
        seriesKey: `split:${i}`,
      })),
    );
    const now = Date.now();
    const from = Math.floor((now - 7 * 86400_000) / 3600000) * 3600000 + 1000;
    const spy = vi.spyOn(metrics, "read");
    try {
      const data = (
        await monitoring.read(
          {
            metric: "model_calls",
            group: "all",
            agentIds: [id],
            range: { from, to: now },
            stepSeconds: 3600,
          },
          now,
        )
      )._unsafeUnwrap();
      const calls = spy.mock.calls.filter(
        ([part]) => part.metric === "model_calls",
      );
      expect(calls.length).toBeGreaterThan(1);
      for (const [i, [part]] of calls.entries())
        if (i > 0) {
          expect(part.from).toBe(calls[i - 1]?.[0].to);
          expect(part.from % 3600000).toBe(0);
        }
      expect(data.series[0]?.points.length).toBe(
        (data.effectiveTo - data.effectiveFrom) / 3600000,
      );
      expect(data.series[0]?.points.every((p) => !p.value)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
  it("keeps the current runner sample separate from an empty open bucket", async () => {
    const { database, scopes, runner, monitoring } = getContainer().cradle;
    const root = await scopes.first();
    const id = randomUUID();
    await database.insert(agentTable).values({
      id,
      scopeId: root.id,
      address: id,
      name: id,
      role: "",
      instructions: "",
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      deskSessionId: id,
    });
    const now = Math.floor(Date.now() / 10000) * 10000 + 1000;
    const spy = vi
      .spyOn(runner, "status")
      .mockReturnValue({ state: "on", sampledAt: now - 2000, cpuPercent: 37 });
    try {
      const data = (
        await monitoring.read(
          {
            metric: "machine_cpu_percent",
            agentIds: [id],
            range: "1h",
            stepSeconds: 10,
            group: "all",
          },
          now,
        )
      )._unsafeUnwrap();
      expect(data.current).toBe(0.37);
      expect(data.series[0]?.points.at(-1)?.value).toBeNull();
      const excluded = (
        await scopes.create({ name: "Unrelated selection" }, person)
      )._unsafeUnwrap();
      const filtered = (
        await monitoring.read(
          {
            metric: "machine_cpu_percent",
            agentIds: [id],
            scopeIds: [excluded.id],
            range: "1h",
            stepSeconds: 10,
            group: "all",
          },
          now,
        )
      )._unsafeUnwrap();
      expect(filtered.current).toBeUndefined();
      expect(filtered.machineOff).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
  it("counts overlapping tags only once in Other and the overall total", () => {
    const point = {
      at: 0,
      end: 10000,
      elapsedSeconds: 10,
      partial: false,
      value: 3,
      amount: 3,
      reportedCount: 1,
      missingCount: 0,
      unknownCoverageCount: 0,
    };
    const result = groupTags(
      [
        {
          tags: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"],
          points: [point],
        },
        { tags: [], points: [point] },
      ],
      true,
    );
    expect(result.overall[0]?.value).toBe(6);
    expect(result.series).toHaveLength(9);
    expect(result.series.at(-1)?.points[0]?.value).toBe(3);
  });
  it("lists plan windows by connection name from recorded quota", async () => {
    const { database, monitoring, metrics } = getContainer().cradle;
    await database
      .insert(modelConnectionTable)
      .values({ id: "conn-plans0000000", kind: "anthropic", name: "Max" });
    const now = Date.now();
    const hour = 3_600_000;
    const reading = (
      at: number,
      used: number,
      reset: number,
      window: string,
    ) => {
      metrics.recordGauge({
        metric: "quota_used",
        at,
        value: used,
        labels: { connection: "conn-plans0000000", window },
        sourceKey: `quota:conn-plans0000000|${reset}|${String(at)}:${window}`,
      });
    };
    reading(now - 9 * hour, 0.4, now - 6 * hour, "5h");
    reading(now - 7 * hour, 1, now - 6 * hour, "5h");
    reading(now - 30 * 60_000, 0.2, now + 2 * hour, "5h");
    reading(now - 30 * 60_000, 0.5, now + 3 * 86_400_000, "7d");
    reading(now - 30 * 60_000, 0.5, now + hour, "credits");
    await metrics.flush(now);
    const result = MonitoringPlansDto.parse(await monitoring.plans(now));
    expect(result.plans).toHaveLength(1);
    expect(result.plans[0]?.name).toBe("Max");
    expect(result.plans[0]?.windows.map((w) => w.id)).toEqual(["5h", "7d"]);
    const short = result.plans[0]?.windows[0];
    expect(short?.past).toEqual([
      expect.objectContaining({ used: 1, ranOutAt: now - 7 * hour }),
    ]);
    expect(short?.current).toMatchObject({ used: 0.2, reset: now + 2 * hour });
  });
  it("bounds 30-day graphs to about 300 points and a whole retained bucket", () => {
    const now = Date.now();
    const range = 30 * 86400000;
    const step = monitoringStep(now - range, now, now);
    expect(step % 600).toBe(0);
    expect(Math.ceil(range / 1000 / step)).toBeLessThanOrEqual(300);
  });
  it("adds groups until Other is at most a tenth, up to eight", () => {
    expect(visibleCount([50, 30, 15, 3, 2])).toBe(3);
    expect(visibleCount([50, 30, 15, 5])).toBe(4);
    expect(visibleCount(Array.from({ length: 20 }, () => 5))).toBe(8);
    expect(visibleCount([0, 0, 0])).toBe(3);
    expect(visibleCount(Array.from({ length: 9 }, () => 5))).toBe(8);
  });
  it("tells unrecorded time from a stopped machine", () => {
    const point = (at: number, value: number | null) => ({
      at,
      end: at + 10,
      elapsedSeconds: 10,
      partial: false,
      value,
      amount: null,
      reportedCount: 0,
      missingCount: 0,
      unknownCoverageCount: 0,
    });
    const points = [
      point(0, 1),
      point(10, null),
      point(20, null),
      point(30, 1),
    ];
    expect(emptyBands(points, [true, false, true, true], true, 100)).toEqual([
      { kind: "not_recorded", from: 10, to: 20 },
      { kind: "off", from: 20, to: 30 },
    ]);
    expect(emptyBands(points, [true, false, true, true], false, 100)).toEqual([
      { kind: "not_recorded", from: 10, to: 20 },
    ]);
    expect(peakOf(points, [3, null, null, 2])).toEqual({ at: 0, value: 3 });
    expect(peakOf([point(0, 5), point(10, 5)], undefined)).toBeNull();
    expect(
      peakOf([point(0, 0), point(10, 5), point(20, 0)], undefined),
    ).toEqual({ at: 10, value: 5 });
  });
});
