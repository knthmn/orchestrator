import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MachineStatus } from "@/server/machines/machineStats";
import type { SystemMetrics } from "@/server/metrics/systemMetrics";
import type { Observation } from "@/server/metrics/types";

import { MetricsSampler } from "./MetricsSampler";

const NOW = 50_000;

function fixture(statuses: Record<string, MachineStatus> = {}) {
  const observations: Observation[] = [];
  const deps = {
    agents: {
      listAll: vi.fn(() =>
        Promise.resolve(
          Object.keys(statuses).map((id) => ({
            id,
            deskSessionId: `desk-${id}`,
          })),
        ),
      ),
    },
    agentSessions: {
      activity: vi.fn((sessionIds: readonly string[]) =>
        Promise.resolve(
          sessionIds.map((sessionId, index) => ({
            sessionId,
            working: index === 0,
          })),
        ),
      ),
    },
    runner: {
      status: vi.fn((id: string) => statuses[id] ?? { state: "off" as const }),
    },
    metrics: {
      recordGauge: vi.fn((observation: Observation) =>
        observations.push(observation),
      ),
    },
    logger: { warn: vi.fn() },
  };
  const readSystemMetrics = vi.fn((): Promise<SystemMetrics> =>
    Promise.resolve({
      containerMemoryBytes: 400,
      hostSwapBytes: 0,
    }),
  );
  const sampler = new MetricsSampler(
    deps as unknown as ConstructorParameters<typeof MetricsSampler>[0],
    {
      bootId: "test-boot",
      readSystemMetrics,
    },
  );
  return { deps, sampler, observations, readSystemMetrics };
}

afterEach(() => vi.useRealTimers());

describe("MetricsSampler", () => {
  it("samples fresh machines and working desks with one batched activity lookup", async () => {
    const { sampler, deps, observations } = fixture({
      a: {
        state: "on",
        sampledAt: NOW - 5000,
        memoryUsedBytes: 100,
        cpuPercent: 0,
      },
      b: { state: "off" },
      c: {
        state: "starting",
        sampledAt: NOW,
        memoryUsedBytes: 50,
        cpuPercent: 25,
      },
    });
    await sampler.sample(NOW);
    expect(deps.agentSessions.activity).toHaveBeenCalledExactlyOnceWith([
      "desk-a",
      "desk-b",
      "desk-c",
    ]);
    expect(deps.runner.status).toHaveBeenCalledTimes(3);
    expect(observations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metric: "machine_memory_bytes",
          agentId: "a",
          value: 100,
          at: NOW,
          labels: {},
        }),
        expect.objectContaining({
          metric: "machine_cpu_percent",
          agentId: "a",
          value: 0,
        }),
        expect.objectContaining({ metric: "running_machines", value: 1 }),
        expect.objectContaining({ metric: "active_agents", value: 1 }),
        expect.objectContaining({
          metric: "container_memory_bytes",
          value: 400,
        }),
        expect.objectContaining({ metric: "host_swap_bytes", value: 0 }),
      ]),
    );
    expect(observations).toHaveLength(6);
  });

  it("leaves stale, missing and future guest samples absent without changing running count", async () => {
    const { sampler, observations } = fixture({
      stale: {
        state: "on",
        sampledAt: NOW - 15_001,
        memoryUsedBytes: 100,
        cpuPercent: 10,
      },
      missing: { state: "on", memoryUsedBytes: 100 },
      future: { state: "on", sampledAt: NOW + 1, cpuPercent: 10 },
      boundary: { state: "on", sampledAt: NOW - 15_000, cpuPercent: 0 },
    });
    await sampler.sample(NOW);
    expect(
      observations.filter((sample) => sample.agentId !== undefined),
    ).toEqual([
      expect.objectContaining({
        metric: "machine_cpu_percent",
        agentId: "boundary",
        value: 0,
      }),
    ]);
    expect(observations).toContainEqual(
      expect.objectContaining({ metric: "running_machines", value: 4 }),
    );
  });

  it("skips invalid guest values independently", async () => {
    const { sampler, observations } = fixture({
      a: {
        state: "on",
        sampledAt: NOW,
        memoryUsedBytes: Number.NaN,
        cpuPercent: 25,
      },
      b: {
        state: "on",
        sampledAt: NOW,
        memoryUsedBytes: -1,
        cpuPercent: Infinity,
      },
    });
    await sampler.sample(NOW);
    expect(
      observations.filter((sample) => sample.agentId !== undefined),
    ).toEqual([
      expect.objectContaining({ metric: "machine_cpu_percent", value: 25 }),
    ]);
  });

  it("measures zero counts when no agents exist", async () => {
    const { sampler, observations } = fixture();
    await sampler.sample(NOW);
    expect(observations).toContainEqual(
      expect.objectContaining({ metric: "running_machines", value: 0 }),
    );
    expect(observations).toContainEqual(
      expect.objectContaining({ metric: "active_agents", value: 0 }),
    );
  });

  it("uses distinct source identities across ticks and sampler boots", async () => {
    const first = fixture({
      a: { state: "on", sampledAt: NOW, memoryUsedBytes: 100 },
    });
    await first.sampler.sample(NOW);
    await first.sampler.sample(NOW);
    const keys = first.observations.map((sample) => sample.sourceKey);
    expect(new Set(keys).size).toBe(keys.length);
    const second = new MetricsSampler(
      first.deps as unknown as ConstructorParameters<typeof MetricsSampler>[0],
      { bootId: "other-boot", readSystemMetrics: first.readSystemMetrics },
    );
    await second.sample(NOW);
    const allKeys = first.observations.map((sample) => sample.sourceKey);
    expect(new Set(allKeys).size).toBe(allKeys.length);
  });

  it("does not overlap manual samples and waits for pending collection on stop", async () => {
    const { sampler, deps, observations } = fixture();
    let resolve!: (agents: never[]) => void;
    deps.agents.listAll.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const first = sampler.sample(NOW);
    const second = sampler.sample(NOW + 1);
    expect(second).toBe(first);
    expect(deps.agents.listAll).toHaveBeenCalledTimes(1);
    let stopped = false;
    const stop = sampler.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    resolve([]);
    await Promise.all([first, second, stop]);
    expect(stopped).toBe(true);
    expect(observations).toHaveLength(4);
  });

  it("starts and stops idempotently with ten-second ticks and no overlapping timer passes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { sampler, deps } = fixture();
    sampler.start();
    sampler.start();
    await vi.advanceTimersByTimeAsync(9999);
    expect(deps.agents.listAll).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.agents.listAll).toHaveBeenCalledTimes(1);
    await sampler.stop();
    await sampler.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(deps.agents.listAll).toHaveBeenCalledTimes(1);
    sampler.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(deps.agents.listAll).toHaveBeenCalledTimes(2);
    await sampler.stop();
  });

  it("does not fabricate a running count after runner failures", async () => {
    const { sampler, deps, observations } = fixture({ a: { state: "on" } });
    deps.runner.status.mockImplementation(() => {
      throw new Error("private content");
    });
    await sampler.sample(NOW);
    expect(
      observations.some((sample) => sample.metric === "running_machines"),
    ).toBe(false);
    expect(
      observations.some((sample) => sample.metric === "active_agents"),
    ).toBe(true);
    expect(JSON.stringify(deps.logger.warn.mock.calls)).not.toContain(
      "private content",
    );
  });

  it("keeps system gauges independent of agent-list and activity failures", async () => {
    const { sampler, deps, observations } = fixture();
    deps.agents.listAll.mockRejectedValueOnce(new Error("private content"));
    await sampler.sample(NOW);
    expect(observations.map((sample) => sample.metric).sort()).toEqual([
      "container_memory_bytes",
      "host_swap_bytes",
    ]);
    deps.agentSessions.activity.mockRejectedValueOnce(
      new Error("private content"),
    );
    await sampler.sample(NOW);
    expect(
      observations.filter((sample) => sample.metric === "active_agents"),
    ).toHaveLength(0);
    expect(JSON.stringify(deps.logger.warn.mock.calls)).not.toContain(
      "private content",
    );
  });

  it("leaves unsupported system metrics absent with bounded diagnostics", async () => {
    const { sampler, deps, observations, readSystemMetrics } = fixture();
    readSystemMetrics.mockResolvedValue({});
    await sampler.sample(NOW);
    await sampler.sample(NOW);
    expect(
      observations.every(
        (sample) =>
          sample.metric === "running_machines" ||
          sample.metric === "active_agents",
      ),
    ).toBe(true);
    expect(deps.logger.warn).toHaveBeenCalledTimes(2);
  });

  it("keeps unavailable system sources absent and bounds content-free diagnostics", async () => {
    const { sampler, deps, observations, readSystemMetrics } = fixture();
    readSystemMetrics.mockRejectedValue(new Error("private content"));
    await sampler.sample(NOW);
    await sampler.sample(NOW);
    expect(
      observations.some(
        (sample) =>
          sample.metric === "container_memory_bytes" ||
          sample.metric === "host_swap_bytes",
      ),
    ).toBe(false);
    expect(deps.logger.warn).toHaveBeenCalledExactlyOnceWith(
      { code: "system_unavailable" },
      "Metrics sampling source unavailable",
    );
  });
});
