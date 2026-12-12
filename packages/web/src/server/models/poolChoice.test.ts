import { fauxProvider } from "@earendil-works/pi-ai";
import type { QuotaSnapshot, QuotaWindow } from "pi-quota";
import { describe, expect, it } from "vite-plus/test";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import { chooseByUtilization } from "@/server/models/poolChoice";
import type { PoolCandidate } from "@/server/models/pools";

const NOW = 10_000;
const model = fauxProvider({
  provider: "generic",
  models: [{ id: "standard" }],
}).getModel();

function candidate(
  connectionId: ModelConnectionId,
  modelId = "standard",
): PoolCandidate {
  return { connectionId, modelId, thinkingLevel: "off", model };
}

const first = candidate("conn-first0000000");
const second = candidate("conn-second000000");
const catchall = candidate("conn-other0000000");

function window(overrides: Partial<QuotaWindow> = {}): QuotaWindow {
  return {
    id: "period",
    source: "endpoint",
    kind: "fixed",
    observedAt: NOW - 100,
    durationMs: 1000,
    used: 0.2,
    ...overrides,
  };
}

function reading(windows: QuotaWindow[]): { snapshot: QuotaSnapshot } {
  return {
    snapshot: {
      account: "generic-account",
      provider: "generic",
      source: "endpoint",
      observedAt: NOW - 100,
      windows,
    },
  };
}

type Facts = { snapshot?: QuotaSnapshot } | undefined;

function facts(a: Facts, b: Facts): Map<ModelConnectionId, Facts> {
  return new Map([
    [first.connectionId, a],
    [second.connectionId, b],
  ]);
}

function compare(a: QuotaWindow[], b: QuotaWindow[]) {
  return chooseByUtilization(
    [first, second],
    facts(reading(a), reading(b)),
    () => 0,
    NOW,
  );
}

describe("chooseByUtilization", () => {
  it("compares utilization pace rather than raw usage", () => {
    expect(
      compare(
        [window({ used: 0.2, resetsAt: NOW + 500 })],
        [window({ used: 0.3 })],
      ),
    ).toBe(second);
    expect(
      compare(
        [window({ used: 0.2, resetsAt: NOW + 500 })],
        [window({ used: 0.5 })],
      ),
    ).toBe(first);
  });

  it("uses only the longest finite positive connection-wide windows", () => {
    expect(
      compare(
        [
          window({ used: 0.1 }),
          window({ durationMs: 100, used: 1 }),
          window({
            durationMs: 2000,
            used: 1,
            scope: { models: ["standard"] },
          }),
          window({ durationMs: 3000, used: 1, scope: { feature: "generic" } }),
          window({ durationMs: 4000, used: 1, scope: {} }),
          window({ durationMs: Infinity, used: 1 }),
          window({ durationMs: NaN, used: 1 }),
          window({ durationMs: 0, used: 1 }),
          window({ durationMs: -100, used: 1 }),
        ],
        [window({ used: 0.2 })],
      ),
    ).toBe(first);
  });

  it("lets the longest window replace a shorter window regardless of order", () => {
    const windows = [
      window({ durationMs: 100, used: 1 }),
      window({ durationMs: 1000, used: 0.1 }),
    ];
    expect(compare(windows, [window({ used: 0.2 })])).toBe(first);
    expect(compare([...windows].reverse(), [window({ used: 0.2 })])).toBe(
      first,
    );
  });

  it("takes the highest utilization among equally long windows in either order", () => {
    const windows = [window({ used: 0.1 }), window({ used: 0.8 })];
    expect(compare(windows, [window({ used: 0.5 })])).toBe(second);
    expect(compare([...windows].reverse(), [window({ used: 0.5 })])).toBe(
      second,
    );
  });

  it("clears spent usage only when the window reset since its reading", () => {
    for (const resetsAt of [NOW - 50, NOW]) {
      expect(
        compare(
          [window({ used: 1, status: "exhausted", resetsAt })],
          [window({ used: 0.1 })],
        ),
      ).toBe(first);
    }
    expect(
      compare(
        [window({ used: 0.8, resetsAt: NOW - 200 })],
        [window({ used: 0.5 })],
      ),
    ).toBe(second);
  });

  it("retains valid fresh usage when reset timing is absent", () => {
    expect(compare([window({ used: 0.8 })], [window({ used: 0.5 })])).toBe(
      second,
    );
  });

  it("ranks exhausted plans after all unspent plans but before catchall", () => {
    for (const spent of [
      window({ used: 1 }),
      window({ used: 0.1, status: "exhausted" }),
    ]) {
      expect(
        compare([spent], [window({ used: 0.99, resetsAt: NOW + 999 })]),
      ).toBe(second);
      expect(
        chooseByUtilization(
          [catchall, first],
          facts(reading([spent]), undefined),
          () => 0,
          NOW,
        ),
      ).toBe(first);
    }
  });

  it("gives missing readings and missing rankable windows zero utilization", () => {
    const missingDuration = window();
    delete missingDuration.durationMs;
    for (const missing of [
      {},
      reading([]),
      reading([missingDuration]),
      reading([window({ scope: { models: ["standard"] } })]),
    ]) {
      expect(
        chooseByUtilization(
          [second, first],
          facts(missing, reading([window({ used: 0.1 })])),
          () => 0,
          NOW,
        ),
      ).toBe(first);
    }
  });

  it("uses adapter facts only and randomly chooses unsupported catchall pairs", () => {
    const candidates = [first, second, catchall];
    for (let index = 0; index < candidates.length; index++) {
      const counts: number[] = [];
      expect(
        chooseByUtilization(
          candidates,
          new Map(),
          (count) => {
            counts.push(count);
            return index;
          },
          NOW,
        ),
      ).toBe(candidates[index]);
      expect(counts).toEqual([3]);
    }
    expect(
      chooseByUtilization(
        [catchall, first, second],
        facts(undefined, {}),
        () => 0,
        NOW,
      ),
    ).toBe(second);
  });

  it("chooses uniformly across tied plan pairs, not connections", () => {
    const anotherModel = candidate(first.connectionId, "alternative");
    const candidates = [first, second, anotherModel];
    for (let index = 0; index < candidates.length; index++) {
      expect(
        chooseByUtilization(
          [catchall, ...candidates],
          facts({}, {}),
          (count) => {
            expect(count).toBe(3);
            return index;
          },
          NOW,
        ),
      ).toBe(candidates[index]);
    }
  });

  it("keeps all exhausted plans eligible for random tie breaking", () => {
    expect(
      chooseByUtilization(
        [first, second],
        facts(
          reading([window({ used: 1 })]),
          reading([window({ status: "exhausted" })]),
        ),
        (count) => {
          expect(count).toBe(2);
          return 1;
        },
        NOW,
      ),
    ).toBe(second);
  });

  it("clamps usage and treats absent or NaN usage as zero", () => {
    const missingUsage = window();
    delete missingUsage.used;
    for (const unused of [
      missingUsage,
      window({ used: NaN }),
      window({ used: -0.5 }),
    ]) {
      expect(compare([unused], [window({ used: 0.1 })])).toBe(first);
    }
    expect(compare([window({ used: 2 })], [window({ used: 0.99 })])).toBe(
      second,
    );
  });

  it("handles zero elapsed and future starts without tying unspent to spent", () => {
    for (const resetsAt of [NOW + 1000, NOW + 2000]) {
      expect(
        compare([window({ used: 0, resetsAt })], [window({ used: 0.1 })]),
      ).toBe(first);
      expect(
        compare([window({ used: 0.2, resetsAt })], [window({ used: 0.99 })]),
      ).toBe(second);
      expect(
        compare([window({ used: 1 })], [window({ used: 0.2, resetsAt })]),
      ).toBe(second);
    }
  });

  it("falls back to used share for invalid reset timing", () => {
    for (const resetsAt of [NaN, Infinity, -Infinity]) {
      expect(
        compare([window({ used: 0.2, resetsAt })], [window({ used: 0.3 })]),
      ).toBe(first);
    }
  });

  it("rejects an empty candidate list", () => {
    expect(() => chooseByUtilization([], new Map(), () => 0, NOW)).toThrow(
      "No pool candidate",
    );
  });
});
