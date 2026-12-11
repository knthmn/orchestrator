import { fauxProvider } from "@earendil-works/pi-ai";
import type { QuotaSnapshot, QuotaWindow } from "pi-quota";
import { parseAnthropicUnifiedHeaders } from "pi-quota/adapters";
import { describe, expect, it } from "vite-plus/test";

import {
  chooseByLottery,
  type PoolLotteryFacts,
} from "@/server/models/poolLottery";
import type { PoolCandidate } from "@/server/models/pools";
import {
  API_ID,
  CLAUDE_CODE_MODELS,
} from "@/server/vendor/pi-claude-code/model-catalog";

const NOW = 1_000_000;
const A = "conn-work00000000";
const B = "conn-home00000000";
const model = fauxProvider({ provider: A }).getModel();
const candidate = (
  connectionId: PoolCandidate["connectionId"],
  modelId = "opus",
): PoolCandidate => ({
  connectionId,
  modelId,
  model,
  thinkingLevel: "off",
});
const a = candidate(A);
const b = candidate(B);
const quotaWindow = (overrides: Partial<QuotaWindow> = {}): QuotaWindow => ({
  id: "weekly",
  observedAt: NOW,
  source: "headers",
  kind: "rolling",
  durationMs: 7 * 24 * 3_600_000,
  used: 0,
  ...overrides,
});
const snapshot = (...windows: QuotaWindow[]): QuotaSnapshot => ({
  account: A,
  provider: A,
  observedAt: NOW,
  source: "headers",
  windows,
});
const facts = (
  overrides: Partial<PoolLotteryFacts> = {},
): PoolLotteryFacts => ({
  supportedPlan: true,
  weight: 1,
  activeCount: 0,
  ...overrides,
});
function pick(
  first: Partial<PoolLotteryFacts> = {},
  second: Partial<PoolLotteryFacts> = {},
  connectionDraw = 0,
  candidates = [a, b],
  modelDraw = 0,
) {
  const draws = [connectionDraw, modelDraw];
  return chooseByLottery(
    candidates,
    new Map([
      [A, facts(first)],
      [B, facts(second)],
    ]),
    () => draws.shift() ?? 0,
    NOW,
  );
}

describe("chooseByLottery", () => {
  it("uses strict deterministic ticket boundaries", () => {
    expect(pick({}, {}, 0)).toBe(a);
    expect(pick({}, {}, 0.5 - Number.EPSILON)).toBe(a);
    expect(pick({}, {}, 0.5)).toBe(b);
    expect(pick({}, {}, 1 - Number.EPSILON)).toBe(b);
  });

  it("weights remaining capacity in a two-to-one ratio", () => {
    const first = { snapshot: snapshot(quotaWindow({ used: 0.2 })) };
    const second = { snapshot: snapshot(quotaWindow({ used: 0.6 })) };
    expect(pick(first, second, 2 / 3 - 1e-10)).toBe(a);
    expect(pick(first, second, 2 / 3 + 1e-10)).toBe(b);
  });

  it("preserves probabilities when all capacity weights are scaled", () => {
    for (const scale of [Number.MIN_VALUE, 0.1, 1, 10, 1e300]) {
      const first = { weight: scale, activeCount: 5 };
      const second = { weight: 2 * scale, activeCount: 5 };
      const boundary = 1 / 1.75 / (1 / 1.75 + 2 / 1.375);
      expect(pick(first, second, boundary - 1e-10)).toBe(a);
      expect(pick(first, second, boundary + 1e-10)).toBe(b);
    }
  });

  it("discounts tickets for active load and accounts for relative capacity", () => {
    expect(pick({}, {}, 0.4)).toBe(a);
    expect(pick({ activeCount: 10 }, {}, 0.4)).toBe(b);
    expect(pick({ activeCount: 10 }, {}, 1 / 3 - 1e-10)).toBe(a);
    expect(pick({ activeCount: 1 }, {}, 1 / 2.1 - 1e-10)).toBe(a);
    expect(pick({ activeCount: 1 }, {}, 1 / 2.1 + 1e-10)).toBe(b);
  });

  it("draws connections once regardless of their number of models", () => {
    const sonnet = candidate(A, "sonnet");
    const haiku = candidate(A, "haiku");
    const candidates = [a, sonnet, haiku, b];
    expect(pick({}, {}, 0.5, candidates)).toBe(b);
    expect(pick({}, {}, 0, candidates, 0)).toBe(a);
    expect(pick({}, {}, 0, candidates, 1 / 3)).toBe(sonnet);
    expect(pick({}, {}, 0, candidates, 2 / 3)).toBe(haiku);
    expect(pick({}, {}, 0, candidates, 1 - Number.EPSILON)).toBe(haiku);
  });

  it("filters short near-full windows before preferring supported plans", () => {
    const first = {
      snapshot: snapshot(
        quotaWindow({ used: 0.1 }),
        quotaWindow({ id: "5h", durationMs: 5 * 3_600_000, used: 0.9 }),
      ),
    };
    expect(pick(first, { supportedPlan: false })).toBe(b);
    expect(
      pick(
        { snapshot: snapshot(quotaWindow({ status: "exhausted" })) },
        { supportedPlan: false },
      ),
    ).toBe(b);
  });

  it("matches model scopes without excluding other models on that connection", () => {
    const sonnet = candidate(A, "sonnet");
    const first = {
      snapshot: snapshot(
        quotaWindow({ used: 0.9, scope: { models: ["opus"] } }),
      ),
    };
    expect(pick(first, {}, 0)).toBe(b);
    expect(pick(first, {}, 0, [a, sonnet, b])).toBe(sonnet);
    expect(
      pick({
        snapshot: snapshot(
          quotaWindow({ used: 1, scope: { models: ["other"] } }),
        ),
      }),
    ).toBe(a);
  });

  it("matches parsed Anthropic family scopes to catalog models and the default route", () => {
    for (const [id, family] of [
      ["claude-sonnet-5-5", "sonnet"],
      ["default", "opus"],
      ["claude-opus-5-5", "opus"],
    ]) {
      const entry = CLAUDE_CODE_MODELS.find((item) => item.id === id);
      if (entry === undefined || family === undefined)
        throw new Error("Missing catalog model");
      const scoped = {
        ...candidate(A, entry.id),
        model: { ...entry, provider: A },
      };
      const observation = parseAnthropicUnifiedHeaders(
        {
          "anthropic-ratelimit-unified-representative-claim": `seven_day_${family}`,
          [`anthropic-ratelimit-unified-seven_day_${family}-utilization`]:
            "0.95",
        },
        NOW,
      );
      if (observation === undefined) throw new Error("Missing parsed quota");
      expect(
        chooseByLottery(
          [scoped, b],
          new Map([
            [
              A,
              facts({ snapshot: { ...observation, account: A, provider: A } }),
            ],
            [B, facts({ supportedPlan: false })],
          ]),
          () => 0,
          NOW,
        ),
      ).toBe(b);
      expect(scoped.model.api).toBe(API_ID);
    }
  });

  it("ignores feature quotas even when their model scope matches", () => {
    expect(
      pick({
        snapshot: snapshot(
          quotaWindow({
            status: "exhausted",
            scope: { feature: "search", models: ["opus"] },
          }),
        ),
      }),
    ).toBe(a);
  });

  it("prefers supported plans without requiring a quota reading", () => {
    expect(pick({}, { supportedPlan: false }, 0.99)).toBe(a);
    expect(pick({ supportedPlan: false }, {}, 0)).toBe(b);
    expect(pick({ supportedPlan: false }, { supportedPlan: false }, 0.75)).toBe(
      b,
    );
  });

  it("keeps all near-limit candidates and still applies plan preference", () => {
    const near = { snapshot: snapshot(quotaWindow({ used: 0.9 })) };
    expect(pick(near, near, 0)).toBe(a);
    expect(pick(near, near, 0.99)).toBe(b);
    expect(pick(near, { ...near, supportedPlan: false }, 0.99)).toBe(a);
  });

  it("counts windows reset at or before now as unused even if exhausted", () => {
    for (const resetsAt of [NOW - 1, NOW]) {
      expect(
        pick(
          {
            snapshot: snapshot(
              quotaWindow({ used: 1, status: "exhausted", resetsAt }),
            ),
          },
          {},
          0.49,
        ),
      ).toBe(a);
    }
    expect(
      pick({ snapshot: snapshot(quotaWindow({ used: 1, resetsAt: NOW + 1 })) }),
    ).toBe(b);
  });

  it("uses only the longest unscoped window, breaking duration ties by most used", () => {
    const first = {
      snapshot: snapshot(
        quotaWindow({ used: 0.2 }),
        quotaWindow({ id: "tie", used: 0.6 }),
        quotaWindow({ id: "short", durationMs: 1, used: 0.8 }),
        quotaWindow({
          id: "model",
          durationMs: 1e12,
          used: 0.8,
          scope: { models: ["opus"] },
        }),
        quotaWindow({
          id: "feature",
          durationMs: 1e12,
          used: 1,
          scope: { feature: "search" },
        }),
      ),
    };
    const second = { snapshot: snapshot(quotaWindow({ used: 0.2 })) };
    expect(pick(first, second, 1 / 3 - 1e-10)).toBe(a);
    expect(pick(first, second, 1 / 3 + 1e-10)).toBe(b);
  });

  it("treats missing used fractions and missing duration windows as zero quota use", () => {
    for (const reading of [
      undefined,
      snapshot(),
      snapshot({
        id: "unknown",
        observedAt: NOW,
        source: "headers",
        kind: "rolling",
      }),
      snapshot({
        id: "no-duration",
        observedAt: NOW,
        source: "headers",
        kind: "rolling",
        used: 0.8,
      }),
    ]) {
      expect(pick({ snapshot: reading }, {}, 0.49)).toBe(a);
      expect(pick({ snapshot: reading }, {}, 0.51)).toBe(b);
    }
  });

  it("clamps quota fractions and falls back to weight and load when all depleted", () => {
    const depleted = snapshot(quotaWindow({ used: 5 }));
    expect(
      pick({ snapshot: snapshot(quotaWindow({ used: -1 })) }, {}, 0.49),
    ).toBe(a);
    expect(
      pick(
        { snapshot: depleted, activeCount: 10 },
        { snapshot: depleted },
        1 / 3 - 1e-10,
      ),
    ).toBe(a);
    expect(
      pick(
        { snapshot: depleted, activeCount: 10 },
        { snapshot: depleted },
        1 / 3 + 1e-10,
      ),
    ).toBe(b);
    expect(
      pick(
        { snapshot: depleted, weight: 2 },
        { snapshot: depleted },
        2 / 3 - 1e-10,
      ),
    ).toBe(a);
    expect(
      pick(
        { snapshot: depleted, weight: 2 },
        { snapshot: depleted },
        2 / 3 + 1e-10,
      ),
    ).toBe(b);
  });

  it("handles extreme finite weights and loads without overflow or NaN", () => {
    expect(
      pick({ weight: Number.MAX_VALUE }, { weight: Number.MAX_VALUE }, 0.49),
    ).toBe(a);
    expect(
      pick({ weight: Number.MAX_VALUE }, { weight: Number.MAX_VALUE }, 0.51),
    ).toBe(b);
    expect(
      pick({ weight: Number.MIN_VALUE }, { weight: Number.MAX_VALUE }, 0),
    ).toBe(b);
    expect(
      pick(
        { activeCount: Number.MAX_VALUE },
        { activeCount: Number.MAX_VALUE },
        0.49,
      ),
    ).toBe(a);
    expect(
      pick(
        { activeCount: Number.MAX_VALUE },
        { activeCount: Number.MAX_VALUE },
        0.51,
      ),
    ).toBe(b);
  });

  it("rejects empty pools, missing facts and invalid weights", () => {
    expect(() => chooseByLottery([], new Map(), () => 0, NOW)).toThrow(
      "No candidate",
    );
    expect(() => chooseByLottery([a], new Map(), () => 0, NOW)).toThrow(
      "Missing connection",
    );
    for (const weight of [0, -1, Infinity, NaN]) {
      expect(() => pick({ weight })).toThrow("positive and finite");
    }
    for (const activeCount of [-1, Infinity, NaN]) {
      expect(() => pick({ activeCount })).toThrow("nonnegative and finite");
    }
  });
});
