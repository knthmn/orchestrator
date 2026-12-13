import type { QuotaObservation, QuotaWindow } from "pi-quota";
import { describe, it, expect } from "vite-plus/test";

import { useTestDependencies } from "@/server/testUtils";

import { recordQuota, readQuotaHistory } from "./quotaHistory";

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
  it("separates cycles in one bucket, accounts, windows and connections, without bridging missing buckets", async () => {
    const metrics = getContainer().resolve("metrics");
    const id = "conn-history00000";
    const write = (
      at: number,
      used: number,
      account = id,
      connection = id,
      w = rolling,
    ) => {
      const observation: QuotaObservation = {
        source: "headers",
        observedAt: at,
        windows: [{ ...w, used, observedAt: at }],
      };
      recordQuota(metrics, connection, account, observation);
      recordQuota(metrics, connection, account, observation);
    };
    write(start - 1, 0.98);
    write(start + 1, 0);
    write(start + 1, 0);
    write(start + 60_000, 0.88, id + ":retired");
    write(start + 120_000, 0.34);
    write(start + 122_000, 0.9, id, id, { ...rolling, id: "7d" });
    write(start + 123_000, 0.7, "other", "other");
    const result = await readQuotaHistory(metrics, id, rolling, id, now);
    expect(result).toMatchObject({ known: true, start, end: rolling.resetsAt });
    expect(result.points.filter((p) => p.used !== null)).toEqual([
      { at: start + 1, used: 0 },
      { at: start + 120_000, used: 34 },
    ]);
    expect(
      result.points.some(
        (p) => p.at > start + 1 && p.at < start + 120_000 && p.used === null,
      ),
    ).toBe(true);
    const counts = (
      await metrics.read(
        {
          metric: "quota_used",
          labelFilters: { connection: id, window: "5h" },
          aggregation: "last",
          groupBy: "total",
          from: start - 20_000,
          to: now,
        },
        now,
      )
    )._unsafeUnwrap();
    expect(
      counts.groups[0]?.points.reduce((n, p) => n + p.sampleCount, 0),
    ).toBe(5);
  });
  it("keeps an observed zero with unknown bounds, skips missing usage, and clips a known expired reset", async () => {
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
    const result = await readQuotaHistory(
      metrics,
      connection,
      w,
      connection,
      now,
    );
    expect(result).toMatchObject({
      known: false,
      start: now - 86_400_000,
      end: now,
    });
    expect(result.points.filter((p) => p.used !== null)).toEqual([
      { at, used: 0 },
    ]);
    const invalid = await readQuotaHistory(
      metrics,
      connection,
      { ...w, resetsAt: 1e20, durationMs: 12345.5 },
      connection,
      now,
    );
    expect(invalid).toEqual(result);
    const reset = await readQuotaHistory(
      metrics,
      connection,
      { ...w, resetsAt: at + 1000 },
      connection,
      now,
    );
    expect(reset.points.filter((p) => p.used !== null)).toEqual([]);
  });
});
