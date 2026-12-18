import type { QuotaObservation, QuotaWindow } from "pi-quota";
import { describe, it, expect } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";

import { recordQuota } from "./quotaHistory";

const now = Date.now();
const start = now - 149_123;
const rolling: QuotaWindow = {
  id: "5h",
  observedAt: start,
  source: "headers",
  kind: "rolling",
  resetsAt: start + 18_000_000,
  durationMs: 18_000_000,
};

describe("quota history", () => {
  const { getContainer } = useTestDependencies();
  const read = async (connection: string, window: string) =>
    (
      await getContainer()
        .resolve("metrics")
        .read(
          {
            metric: "quota_used",
            labelFilters: { connection, window },
            aggregation: "last",
            groupBy: "total",
            from: start - 400_000,
            to: now,
            stepSeconds: 10,
          },
          now,
        )
    )._unsafeUnwrap().groups[0]?.points ?? [];

  it("records each observation once per window with its account and reset", async () => {
    const metrics = getContainer().resolve("metrics");
    const id = "conn-history00000";
    const write = (at: number, used: number, account = id, w = rolling) => {
      const observation: QuotaObservation = {
        source: "headers",
        observedAt: at,
        windows: [{ ...w, used, observedAt: at }],
      };
      recordQuota(metrics, id, account, observation);
      recordQuota(metrics, id, account, observation);
    };
    write(start + 1, 0);
    write(start + 60_000, 0.88, `${id}:retired`);
    write(start + 120_000, 0.34);
    write(start + 122_000, 0.9, id, { ...rolling, id: "7d" });
    const points = (await read(id, "5h")).filter((p) => p.value !== null);
    expect(points.reduce((n, p) => n + p.sampleCount, 0)).toBe(3);
    expect(
      points.map((p) => [p.value, p.lastSourceKey?.split("|", 2)]),
    ).toEqual([
      [0, [`quota:${id}`, String(rolling.resetsAt)]],
      [0.88, [`quota:${id}:retired`, String(rolling.resetsAt)]],
      [0.34, [`quota:${id}`, String(rolling.resetsAt)]],
    ]);
    expect((await read(id, "7d")).filter((p) => p.value !== null)).toHaveLength(
      1,
    );
  });

  it("records an unknown reset as 0, keeps a reset after the observation, and skips missing usage", async () => {
    const metrics = getContainer().resolve("metrics");
    const connection = "conn-unknown00000";
    const at = now - 60_000;
    const w: QuotaWindow = {
      id: "custom",
      observedAt: at,
      source: "stream",
      kind: "rolling",
    };
    recordQuota(metrics, connection, connection, {
      source: "stream",
      observedAt: at,
      windows: [
        { ...w, used: 0 },
        { ...w, observedAt: at + 12345 },
      ],
    });
    recordQuota(metrics, connection, connection, {
      source: "headers",
      observedAt: at - 300000,
      windows: [
        { ...w, observedAt: at - 300000, used: 0.93, resetsAt: at - 30000 },
      ],
    });
    const points = (await read(connection, "custom")).filter(
      (p) => p.value !== null,
    );
    expect(
      points.map((p) => [p.value, p.lastSourceKey?.split("|", 2)[1]]),
    ).toEqual([
      [0.93, String(at - 30000)],
      [0, "0"],
    ]);
  });
});
