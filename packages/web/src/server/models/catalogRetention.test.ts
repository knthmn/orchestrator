import { fauxProvider } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vite-plus/test";

import { reconcileCatalog } from "@/server/models/catalogRetention";

const basic = fauxProvider({ models: [{ id: "example" }] }).getModel();
const reasoning = { ...basic, reasoning: true };

describe("catalog reconciliation", () => {
  it("overrides bundled definitions by exact ID without replacing similarly named models", () => {
    const updated = { ...basic, name: "Updated" };
    const sibling = { ...basic, id: "Example" };
    expect(
      reconcileCatalog([], [updated], [basic, sibling], new Map()),
    ).toEqual({ models: [updated, sibling], retained: [] });
  });

  it("drops omitted dynamic entries unless a pool or session still references them", () => {
    const picked = { ...basic, id: "picked" };
    const dropped = { ...basic, id: "dropped" };
    const bundled = { ...basic, id: "bundled" };
    expect(
      reconcileCatalog(
        [basic, picked, dropped],
        [],
        [bundled],
        new Map([
          [basic.id, new Set(["off" as const])],
          [picked.id, new Set()],
        ]),
      ),
    ).toEqual({
      models: [bundled, basic, picked],
      retained: [basic.id, picked.id],
    });
  });

  it("keeps a definition when refreshed or fallback metadata loses a configured level", () => {
    for (const [incoming, bundled] of [
      [[basic], []],
      [[], [basic]],
    ] as const) {
      expect(
        reconcileCatalog(
          [reasoning],
          incoming,
          bundled,
          new Map([[basic.id, new Set(["off", "high"])]]),
        ),
      ).toEqual({ models: [reasoning], retained: [basic.id] });
    }
  });

  it("preserves the native effort of configured thinking levels, not just their labels", () => {
    const original = { ...reasoning, thinkingLevelMap: { high: "high" } };
    const remapped = { ...reasoning, thinkingLevelMap: { high: "low" } };
    expect(
      reconcileCatalog(
        [original],
        [remapped],
        [],
        new Map([[basic.id, new Set(["high"])]]),
      ),
    ).toEqual({ models: [original], retained: [basic.id] });
    expect(
      reconcileCatalog(
        [original],
        [remapped],
        [],
        new Map([[basic.id, new Set(["low"])]]),
      ),
    ).toEqual({ models: [remapped], retained: [] });
  });

  it("accepts equivalent implicit and explicit native efforts without treating every adapter as identity-mapped", () => {
    const codex = { ...reasoning, api: "openai-codex-responses" };
    const explicit = {
      ...codex,
      name: "Updated",
      thinkingLevelMap: { low: "low", off: "none" },
    };
    expect(
      reconcileCatalog(
        [codex],
        [explicit],
        [],
        new Map([[basic.id, new Set(["low", "off"])]]),
      ),
    ).toEqual({ models: [explicit], retained: [] });
    const adaptive = {
      ...reasoning,
      api: "anthropic-messages",
      compat: { forceAdaptiveThinking: true },
    };
    const remapped = { ...adaptive, thinkingLevelMap: { minimal: "minimal" } };
    expect(
      reconcileCatalog(
        [adaptive],
        [remapped],
        [],
        new Map([[basic.id, new Set(["minimal"])]]),
      ),
    ).toEqual({ models: [adaptive], retained: [basic.id] });
  });

  it("keeps configured Z.ai high when the completions adapter stops emitting reasoning_effort", () => {
    const original = {
      ...reasoning,
      api: "openai-completions",
      provider: "zai",
      compat: { thinkingFormat: "zai" as const, supportsReasoningEffort: true },
    };
    for (const compat of [
      { thinkingFormat: "zai" as const, supportsReasoningEffort: false },
      { thinkingFormat: "zai" as const },
    ]) {
      const noEffort = { ...original, compat };
      expect(
        reconcileCatalog(
          [original],
          [noEffort],
          [],
          new Map([[basic.id, new Set(["high"])]]),
        ),
      ).toEqual({ models: [original], retained: [basic.id] });
      expect(
        reconcileCatalog(
          [original],
          [noEffort],
          [],
          new Map([[basic.id, new Set(["off"])]]),
        ),
      ).toEqual({ models: [noEffort], retained: [] });
    }
  });

  it("preserves every previously supported level for an active pick without a configured level", () => {
    const picked = new Map([[basic.id, new Set<never>()]]);
    const remapped = { ...reasoning, thinkingLevelMap: { high: "low" } };
    for (const next of [basic, remapped]) {
      expect(reconcileCatalog([reasoning], [next], [], picked)).toEqual({
        models: [reasoning],
        retained: [basic.id],
      });
    }
    const renamed = { ...reasoning, name: "Renamed" };
    expect(reconcileCatalog([reasoning], [renamed], [], picked)).toEqual({
      models: [renamed],
      retained: [],
    });
  });

  it("adopts compatible changes and stops retaining definitions when references are removed", () => {
    expect(
      reconcileCatalog(
        [reasoning],
        [basic],
        [],
        new Map([[basic.id, new Set(["off"])]]),
      ),
    ).toEqual({ models: [basic], retained: [] });
    expect(reconcileCatalog([reasoning], [], [], new Map())).toEqual({
      models: [],
      retained: [],
    });
  });
});
