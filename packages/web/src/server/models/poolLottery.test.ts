import { fauxProvider } from "@earendil-works/pi-ai";
import type { QuotaSnapshot, QuotaWindow } from "pi-quota";
import { describe, expect, it } from "vite-plus/test";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import {
  chooseByLottery,
  type PoolLotteryFacts,
} from "@/server/models/poolLottery";
import type { PoolCandidate } from "@/server/models/pools";
import {
  API_ID,
  modelFromDiscovery,
  resolvedModelId,
} from "@/server/vendor/pi-claude-code/model-catalog";

const NOW = 10_000;
const model = fauxProvider({
  provider: "generic",
  models: [{ id: "standard" }],
}).getModel();

function candidate(
  connectionId: ModelConnectionId,
  modelId = "standard",
): PoolCandidate {
  return {
    connectionId,
    modelId,
    thinkingLevel: "off",
    model: { ...model, id: modelId },
  };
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

function facts(
  overrides: Partial<PoolLotteryFacts> = {},
  windows?: QuotaWindow[],
): PoolLotteryFacts {
  const snapshot: QuotaSnapshot | undefined =
    windows === undefined
      ? undefined
      : {
          account: "synthetic-account",
          provider: "generic",
          source: "endpoint",
          observedAt: NOW - 100,
          windows,
        };
  return {
    weight: 1,
    recentRequesterCount: 0,
    supportedPlan: true,
    snapshot,
    ...overrides,
  };
}

function readings(
  a = facts(),
  b = facts(),
): Map<ModelConnectionId, PoolLotteryFacts> {
  return new Map([
    [first.connectionId, a],
    [second.connectionId, b],
  ]);
}

function pick(
  map = readings(),
  draw = 0,
  candidates: readonly PoolCandidate[] = [first, second],
  modelDraw = 0,
): PoolCandidate {
  let calls = 0;
  return chooseByLottery(
    candidates,
    map,
    () => (calls++ === 0 ? draw : modelDraw),
    NOW,
  );
}

function firstCount(map: Map<ModelConnectionId, PoolLotteryFacts>): number {
  return Array.from({ length: 600 }, (_, index) => (index + 0.5) / 600).filter(
    (draw) => pick(map, draw) === first,
  ).length;
}

function claude(base: PoolCandidate, id: string): PoolCandidate {
  return { ...base, modelId: id, model: { ...base.model, id, api: API_ID } };
}

describe("chooseByLottery", () => {
  it("draws weighted connections with exact deterministic boundaries", () => {
    const map = readings(facts({ weight: 2 }), facts());
    expect(pick(map, 0)).toBe(first);
    expect(pick(map, 2 / 3 - 1e-12)).toBe(first);
    expect(pick(map, 2 / 3)).toBe(second);
    expect(pick(map, 1 - Number.EPSILON)).toBe(second);
    expect(firstCount(map)).toBe(400);
  });

  it("uses raw unused quota rather than elapsed-window pace", () => {
    expect(
      firstCount(
        readings(
          facts({}, [window({ used: 0.2, resetsAt: NOW + 1 })]),
          facts({}, [window({ used: 0.6, resetsAt: NOW + 999 })]),
        ),
      ),
    ).toBe(400);
  });

  it("penalizes distinct recent requester counts relative to mean weight", () => {
    const map = readings(
      facts({ weight: 2, recentRequesterCount: 10 }),
      facts(),
    );
    expect(pick(map, 8 / 15 - 1e-12)).toBe(first);
    expect(pick(map, 8 / 15 + 1e-12)).toBe(second);
    expect(
      pick(readings(facts({ recentRequesterCount: 10 }), facts()), 0.4),
    ).toBe(second);
  });

  it("is invariant to global weight scaling, including extreme finite weights", () => {
    for (const scale of [1e-300, 1, 1e300]) {
      const map = readings(
        facts({ weight: 2 * scale, recentRequesterCount: 10 }),
        facts({ weight: scale, recentRequesterCount: 3 }),
      );
      expect(firstCount(map)).toBe(374);
    }
    const map = readings(
      facts({ weight: Number.MAX_VALUE, recentRequesterCount: 1 }),
      facts({ weight: Number.MIN_VALUE, recentRequesterCount: 1 }),
    );
    expect(pick(map, 0)).toBe(first);
    expect(pick(map, 0.999)).toBe(first);
    expect(
      pick(
        readings(
          facts({ weight: Number.MIN_VALUE, recentRequesterCount: 1 }),
          facts({ weight: Number.MIN_VALUE, recentRequesterCount: 1 }),
        ),
        0.75,
      ),
    ).toBe(second);
  });

  it("draws uniform distinct models only after drawing a connection", () => {
    const extra = candidate(first.connectionId, "alternative");
    const candidates = [first, second, extra, first];
    expect(pick(readings(), 0.49, candidates, 0)).toBe(first);
    expect(pick(readings(), 0.49, candidates, 0.5)).toBe(extra);
    expect(pick(readings(), 0.5, candidates, 0.99)).toBe(second);
    expect(pick(readings(), 0.01, candidates, 0.99)).toBe(extra);
  });

  it("drops near-full candidates at the threshold, not entire connections", () => {
    const extra = candidate(first.connectionId, "alternative");
    const map = readings(
      facts({}, [window({ used: 0.9, scope: { models: ["standard"] } })]),
    );
    expect(pick(map, 0, [first, extra, second])).toBe(extra);
    expect(pick(readings(facts({}, [window({ used: 0.8999 })])), 0)).toBe(
      first,
    );
    expect(pick(readings(facts({}, [window({ used: 0.9 })])), 0)).toBe(second);
    expect(
      pick(
        readings(facts({}, [window({ used: 0.1, status: "exhausted" })])),
        0,
      ),
    ).toBe(second);
  });

  it("keeps all near-full candidates when there is no healthy alternative", () => {
    const map = readings(
      facts({}, [window({ used: 0.95 })]),
      facts({}, [window({ used: 0.99 })]),
    );
    expect(pick(map, 0)).toBe(first);
    expect(pick(map, 0.99)).toBe(second);
    expect(pick(map, 0, [first])).toBe(first);
  });

  it("falls back to weight and load when all quota tickets are zero", () => {
    const map = readings(
      facts({ weight: 2 }, [window({ used: 1 })]),
      facts({}, [window({ status: "exhausted" })]),
    );
    expect(firstCount(map)).toBe(400);
    expect(pick(map, 0.9)).toBe(second);
    expect(
      firstCount(
        readings(
          facts({ weight: 2, recentRequesterCount: 10 }, [window({ used: 1 })]),
          facts({}, [window({ used: 1 })]),
        ),
      ),
    ).toBe(320);
  });

  it("applies every global window to near-full filtering but only the longest to tickets", () => {
    expect(
      pick(
        readings(
          facts({}, [
            window({ durationMs: 100, used: 0.9 }),
            window({ durationMs: 2000, used: 0 }),
          ]),
        ),
        0,
      ),
    ).toBe(second);
    const windows = [
      window({ durationMs: 100, used: 0.8 }),
      window({ durationMs: 2000, used: 0.2 }),
    ];
    for (const ordered of [windows, [...windows].reverse()]) {
      expect(
        firstCount(
          readings(facts({}, ordered), facts({}, [window({ used: 0.6 })])),
        ),
      ).toBe(400);
    }
  });

  it("takes maximum usage among equal-longest windows independent of order", () => {
    const windows = [window({ used: 0.1 }), window({ used: 0.6 })];
    for (const ordered of [windows, [...windows].reverse()]) {
      expect(
        firstCount(
          readings(facts({}, ordered), facts({}, [window({ used: 0.2 })])),
        ),
      ).toBe(200);
    }
  });

  it("treats windows reset since observation as unused", () => {
    for (const resetsAt of [NOW - 50, NOW]) {
      expect(
        firstCount(
          readings(
            facts({}, [window({ resetsAt, used: 1, status: "exhausted" })]),
            facts(),
          ),
        ),
      ).toBe(300);
    }
    expect(
      pick(readings(facts({}, [window({ resetsAt: NOW - 200, used: 1 })])), 0),
    ).toBe(second);
  });

  it("ignores feature and unrelated model scopes, including combined scopes", () => {
    for (const scope of [
      { feature: "extra" },
      { models: ["unrelated"] },
      { models: ["standard"], feature: "extra" },
      {},
    ]) {
      expect(
        firstCount(readings(facts({}, [window({ used: 1, scope })]), facts())),
      ).toBe(300);
    }
  });

  it("matches Claude families and exact canonical IDs without conflating versions", () => {
    const sonnet = claude(first, "claude-sonnet-4-6");
    const opus = claude(second, "claude-opus-4-6");
    for (const scoped of ["sonnet", "claude-sonnet-4-6"]) {
      expect(
        pick(
          readings(
            facts({}, [window({ used: 0.9, scope: { models: [scoped] } })]),
          ),
          0,
          [sonnet, opus],
        ),
      ).toBe(opus);
    }
    for (const scoped of ["opus", "claude-sonnet-4-5"]) {
      expect(
        pick(
          readings(
            facts({}, [window({ used: 1, scope: { models: [scoped] } })]),
          ),
          0,
          [sonnet, opus],
        ),
      ).toBe(sonnet);
    }
    const legacy = claude(first, "claude-3-5-sonnet-20241022");
    expect(
      pick(
        readings(
          facts({}, [window({ used: 1, scope: { models: ["sonnet"] } })]),
        ),
        0,
        [legacy, opus],
      ),
    ).toBe(opus);
  });

  it("uses discovered resolved metadata rather than the default alias label", () => {
    const original = resolvedModelId("default");
    try {
      for (const id of ["claude-sonnet-4-6", "claude-opus-4-6"]) {
        const discovered = modelFromDiscovery({
          value: "default",
          resolvedModel: id,
          displayName: "Synthetic default",
          description: "Synthetic discovered model",
        });
        const selected = { ...first, modelId: "default", model: discovered };
        expect(resolvedModelId("default")).toBe(id);
        expect(
          pick(
            readings(facts({}, [window({ used: 1, scope: { models: [id] } })])),
            0,
            [selected, second],
          ),
        ).toBe(second);
        expect(
          pick(
            readings(
              facts({}, [
                window({
                  used: 1,
                  scope: {
                    models: [id.includes("sonnet") ? "opus" : "sonnet"],
                  },
                }),
              ]),
            ),
            0,
            [selected, second],
          ),
        ).toBe(selected);
      }
    } finally {
      modelFromDiscovery({
        value: "default",
        resolvedModel: original,
        displayName: "Default",
        description: "Default model",
      });
    }
  });

  it("prefers supported plans only after healthy filtering", () => {
    const map = readings(facts(), facts({ supportedPlan: false }));
    expect(pick(map, 0.99, [second, first, catchall])).toBe(first);
    expect(
      pick(
        readings(
          facts({}, [window({ used: 0.9 })]),
          facts({ supportedPlan: false }),
        ),
        0,
        [first, second],
      ),
    ).toBe(second);
  });

  it("keeps unsupported API groups in weighted catchall without inferring plan support", () => {
    const map = readings(
      facts({ supportedPlan: false, weight: 2 }),
      facts({ supportedPlan: false }),
    );
    expect(firstCount(map)).toBe(400);
    expect(pick(map, 0.9)).toBe(second);
    expect(chooseByLottery([first, second], new Map(), () => 0.75, NOW)).toBe(
      second,
    );
  });

  it("treats missing, unknown and invalid-duration quota as zero ticket usage", () => {
    for (const windows of [
      [],
      [window({ used: NaN })],
      [window({ used: -1 })],
      ...[0, -1, Infinity, NaN].map((durationMs) => [
        window({ durationMs, used: 0.8 }),
      ]),
    ]) {
      expect(firstCount(readings(facts({}, windows), facts()))).toBe(300);
    }
    const missing = window();
    delete missing.used;
    expect(firstCount(readings(facts({}, [missing]), facts()))).toBe(300);
    expect(pick(readings(facts({}, [window({ used: Infinity })])), 0)).toBe(
      second,
    );
  });

  it("rejects empty lists and excludes invalid weights", () => {
    expect(() => chooseByLottery([], new Map(), () => 0, NOW)).toThrow(
      "No pool candidate",
    );
    for (const weight of [0, -1, NaN, Infinity]) {
      expect(pick(readings(facts({ weight }), facts()), 0)).toBe(second);
    }
  });
});
