import { randomUUID } from "node:crypto";

import type { Cradle } from "@/server/cradle";
import { readSystemMetrics } from "@/server/metrics/systemMetrics";
import type { Observation } from "@/server/metrics/types";

type Deps = Pick<
  Cradle,
  "agents" | "agentSessions" | "runner" | "metrics" | "logger"
>;

export type MetricsSamplerOptions = {
  readSystemMetrics?: typeof readSystemMetrics;
  bootId?: string;
};

const INTERVAL_MS = 10_000;
const MAX_SAMPLE_AGE_MS = 15_000;

export class MetricsSampler {
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;
  #started = false;
  #tick = 0;
  readonly #bootId: string;
  readonly #readSystemMetrics: typeof readSystemMetrics;
  readonly #diagnostics = new Set<string>();

  constructor(
    private readonly deps: Deps,
    options: MetricsSamplerOptions = {},
  ) {
    this.#bootId = options.bootId ?? randomUUID();
    this.#readSystemMetrics = options.readSystemMetrics ?? readSystemMetrics;
  }

  start(): void {
    if (this.#started) return;
    this.#started = true;
    this.#timer = setInterval(() => {
      void this.sample();
    }, INTERVAL_MS);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    this.#started = false;
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }

  sample(now = Date.now()): Promise<void> {
    if (this.#running !== undefined) return this.#running;
    this.#running = this.#collect(now)
      .catch(() => {
        this.#diagnose("sample_failed");
      })
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  #diagnose(code: string): void {
    if (this.#diagnostics.has(code)) return;
    this.#diagnostics.add(code);
    this.deps.logger.warn({ code }, "Metrics sampling source unavailable");
  }

  async #collect(now: number): Promise<void> {
    const tick = ++this.#tick;
    const record = (
      metric: Observation["metric"],
      value: number | undefined,
      agentId?: string,
    ) => {
      if (value === undefined || !Number.isFinite(value) || value < 0) return;
      this.deps.metrics.recordGauge({
        metric,
        ...(agentId === undefined ? {} : { agentId }),
        labels: {},
        at: now,
        value,
        sourceKey: `gauge:${this.#bootId}:${tick}:${agentId ?? "system"}:${metric}`,
      });
    };
    await Promise.all([
      (async () => {
        let agents;
        try {
          agents = await this.deps.agents.listAll();
        } catch {
          this.#diagnose("agents_unavailable");
          return;
        }
        let running = 0;
        let complete = true;
        for (const agent of agents) {
          try {
            const status = this.deps.runner.status(agent.id);
            if (status.state !== "on") continue;
            running++;
            if (
              status.sampledAt === undefined ||
              !Number.isFinite(status.sampledAt) ||
              status.sampledAt > now ||
              now - status.sampledAt > MAX_SAMPLE_AGE_MS
            )
              continue;
            record("machine_memory_bytes", status.memoryUsedBytes, agent.id);
            record("machine_cpu_percent", status.cpuPercent, agent.id);
          } catch {
            complete = false;
            this.#diagnose("runner_unavailable");
          }
        }
        if (complete) record("running_machines", running);
        try {
          const sessions = await this.deps.agentSessions.activity(
            agents.map((agent) => agent.deskSessionId),
          );
          const working = new Set(
            sessions
              .filter((session) => session.working)
              .map((session) => session.sessionId),
          );
          record(
            "active_agents",
            agents.filter((agent) => working.has(agent.deskSessionId)).length,
          );
        } catch {
          this.#diagnose("activity_unavailable");
        }
      })(),
      (async () => {
        try {
          const system = await this.#readSystemMetrics();
          record("container_memory_bytes", system.containerMemoryBytes);
          record("host_swap_bytes", system.hostSwapBytes);
          if (system.containerMemoryBytes === undefined)
            this.#diagnose("container_memory_unavailable");
          if (system.hostSwapBytes === undefined)
            this.#diagnose("host_swap_unavailable");
        } catch {
          this.#diagnose("system_unavailable");
        }
      })(),
    ]);
  }
}
