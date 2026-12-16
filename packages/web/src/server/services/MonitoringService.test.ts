import { randomUUID } from "node:crypto";

import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vite-plus/test";

import { agentTable } from "@/server/database/agent.schema";
import { metricSeriesTable } from "@/server/database/metrics.schema";
import { monitoringRouter } from "@/server/endpoints/monitoring.router";
import { useTestDependencies } from "@/server/testUtils";

import { monitoringStep, groupTags } from "./MonitoringService";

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
  it("sums per-machine averages, includes archived descendants, and never multiplies host samples", async () => {
    const { scopes, database, monitoring, metrics } = getContainer().cradle;
    const root = await scopes.root();
    const child = (
      await scopes.create({ parentId: root.id, name: "Example" })
    )._unsafeUnwrap();
    const grandchild = (
      await scopes.create({ parentId: child.id, name: "Nested" })
    )._unsafeUnwrap();
    const now = Date.now();
    const at = Math.floor((now - 30000) / 10000) * 10000;
    for (const [scopeId, values] of [
      [child.id, [10, 30]],
      [grandchild.id, [50]],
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
      scopeIds: [child.id] as string[],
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
    const sibling = (
      await scopes.create({ parentId: root.id, name: "Sibling" })
    )._unsafeUnwrap();
    const siblingAgent = randomUUID();
    await database.insert(agentTable).values({
      id: siblingAgent,
      scopeId: sibling.id,
      address: siblingAgent.slice(0, 6),
      name: siblingAgent,
      role: "",
      instructions: "",
      poolId: await getContainer().cradle.modelPools.defaultPoolId(),
      deskSessionId: siblingAgent,
    });
    metrics.recordGauge({
      metric: "machine_cpu_percent",
      agentId: siblingAgent,
      at,
      value: 7,
      sourceKey: `${siblingAgent}:0`,
      labels: {},
    });
    const both = (
      await monitoring.read(
        {
          ...params,
          scopeIds: [grandchild.id, sibling.id],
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
        .where(eq(agentTable.scopeId, grandchild.id))
    ).map((row) => row.id);
    const picked = (
      await monitoring.read(
        {
          range: params.range,
          stepSeconds: 10,
          agentIds: [...agents, siblingAgent],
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
  it("regroups an archived agent's past readings under its current tags", async () => {
    const { database, scopes, modelPools, metrics, monitoring } =
      getContainer().cradle;
    const id = randomUUID();
    const scope = (
      await scopes.create({
        parentId: (await scopes.root()).id,
        name: "Archive fixture",
      })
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
    const scope = await scopes.root();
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
      value: 120,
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
  it("discovers quota connection and window labels in the unflushed buffer", async () => {
    const { monitoring, metrics } = getContainer().cradle;
    const now = Date.now();
    for (const [window, value] of [
      ["5h", 0.35],
      ["7d", 0.72],
    ] as const)
      metrics.recordGauge({
        metric: "quota_used",
        labels: { connection: "example", window },
        at: now - 15000,
        value,
        sourceKey: `quota:${window}`,
      });
    metrics.recordGauge({
      metric: "quota_used",
      labels: { connection: "example" },
      at: now - 15000,
      value: 0.5,
      sourceKey: "quota:incomplete",
    });
    const data = (
      await monitoring.read(
        { metric: "quota_used", group: "scope", range: "24h" },
        now,
      )
    )._unsafeUnwrap();
    expect(
      data.series.map((s) => [
        s.name,
        s.points.find((p) => p.value !== null)?.value,
      ]),
    ).toEqual([
      ["example / 5h", 35],
      ["example / 7d", 72],
    ]);
  });
  it("reads agents beyond a single History ID batch without dropping later values", async () => {
    const { database, metrics, monitoring, scopes } = getContainer().cradle;
    const parent = await scopes.root();
    const scope = (
      await scopes.create({ parentId: parent.id, name: "Batch fixture" })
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
        s.points.filter((p) => p.value !== null).map((p) => p.value),
      ),
    ).toEqual([20]);
  });
  it("splits a high-cardinality agent without counting shared edge buckets twice", async () => {
    const { scopes, database, metrics, monitoring } = getContainer().cradle;
    const root = await scopes.root();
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
      expect(spy.mock.calls.length).toBeGreaterThan(1);
      for (const [i, [part]] of spy.mock.calls.entries())
        if (i > 0) {
          expect(part.from).toBe(spy.mock.calls[i - 1]?.[0].to);
          expect(part.from % 3600000).toBe(0);
        }
      expect(data.series[0]?.points.length).toBe(
        (data.effectiveTo - data.effectiveFrom) / 3600000,
      );
      expect(data.series[0]?.points.every((p) => p.value === null)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
  it("keeps the current runner sample separate from an empty open bucket", async () => {
    const { database, scopes, runner, monitoring } = getContainer().cradle;
    const root = await scopes.root();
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
        await scopes.create({ parentId: root.id, name: "Unrelated selection" })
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
        { tags: ["a", "b", "c", "d", "e", "f", "g"], points: [point] },
        { tags: [], points: [point] },
      ],
      true,
    );
    expect(result.overall[0]?.value).toBe(6);
    expect(result.series).toHaveLength(6);
    expect(result.series.at(-1)?.points[0]?.value).toBe(3);
  });
  it("bounds 30-day graphs to about 300 points and a whole retained bucket", () => {
    const now = Date.now();
    const range = 30 * 86400000;
    const step = monitoringStep(now - range, now, now);
    expect(step % 600).toBe(0);
    expect(Math.ceil(range / 1000 / step)).toBeLessThanOrEqual(300);
  });
});
