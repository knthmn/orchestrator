import { formatUserAgent } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { BuiltinConnectionKind } from "@/definitions/modelConnection.defn";
import { BUILTIN_SUPPLIERS } from "@/server/models/builtinSuppliers";
import {
  fetchPiCatalog,
  PiCatalogUnsupportedError,
} from "@/server/models/piCatalog";
import { oversizedBody } from "@/server/testOversizedBody";

function respond(body: unknown, headers?: HeadersInit) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json(body, headers ? { headers } : {}));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function fixture(kind: BuiltinConnectionKind = "openai-codex") {
  const model = BUILTIN_SUPPLIERS[kind].factory().getModels()[0];
  if (!model) throw new Error("Expected bundled model");
  return { ...model, id: "catalog-test-chat", name: "Catalog test chat" };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("public supplier catalog", () => {
  it("requests version-selected public metadata without credentials and preserves native model identity", async () => {
    const model = fixture("anthropic-api");
    const fetch = respond([model, { type: "image" }, { type: "classifier" }], {
      etag: 'W/"next"',
      "x-pi-model-catalog-revision": "revision-2",
    });
    const result = await fetchPiCatalog("anthropic-api", '"prior"');
    expect(result).toEqual({
      unchanged: false,
      models: [model],
      etag: 'W/"next"',
      version: "revision-2",
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      new URL(
        "https://pi.dev/api/models/providers/anthropic?types=chat%2Cimage%2Cclassifier",
      ),
      {
        headers: {
          accept: "application/json",
          "user-agent": formatUserAgent(),
          "if-none-match": '"prior"',
        },
        credentials: "omit",
        redirect: "error",
        signal: expect.any(AbortSignal) as unknown,
      },
    );
  });

  it.each(BuiltinConnectionKind.options)(
    "accepts installed %s chat model payloads",
    async (kind) => {
      const models = BUILTIN_SUPPLIERS[kind].factory().getModels();
      respond(models, { "last-modified": "Sun, 06 Nov 2095 08:49:37 GMT" });
      expect(await fetchPiCatalog(kind)).toEqual({ unchanged: false, models });
    },
  );

  it("keeps a bundled definition for an older listing without inventing membership", async () => {
    const model = fixture();
    const bundled = BUILTIN_SUPPLIERS["openai-codex"].factory().getModels()[0];
    if (!bundled) throw new Error("Expected bundled model");
    const entries = [{ ...bundled, name: "Stale catalog name" }, model];
    respond(entries, { "last-modified": "Sun, 06 Nov 1994 08:49:37 GMT" });
    expect(await fetchPiCatalog("openai-codex")).toEqual({
      unchanged: false,
      models: [bundled, model],
    });
    respond(entries, { "last-modified": "Sun, 06 Nov 2095 08:49:37 GMT" });
    expect(await fetchPiCatalog("openai-codex")).toEqual({
      unchanged: false,
      models: entries,
    });
  });

  it.each([{}, { models: null }, { message: "upstream error" }, [null]])(
    "rejects malformed data, not an empty catalog: %j",
    async (body) => {
      respond(body);
      await expect(fetchPiCatalog("openai")).rejects.toThrow(
        "Invalid pi model catalog",
      );
    },
  );
  it("allows an explicit empty catalog and rejects an incompatible minimum client", async () => {
    respond({ models: [] });
    expect(await fetchPiCatalog("openai")).toEqual({
      unchanged: false,
      models: [],
    });
    respond([], { "x-pi-model-catalog-minimum-version": "99999.0.0" });
    await expect(fetchPiCatalog("openai")).rejects.toThrow(
      "Invalid pi model catalog",
    );
  });

  it.each([
    { provider: "different" },
    { baseUrl: "https://invalid.example" },
    { api: "uninstalled" },
    { headers: { Authorization: "test" } },
    { id: "../escape" },
    { name: "bad\u202elabel" },
    { maxTokens: 0 },
    { contextWindow: 1 },
    { reasoning: null },
    { input: ["audio"] },
    { cost: { input: 1 } },
    { thinkingLevelMap: { extreme: "high" } },
    { thinkingLevelMap: { high: "unsupported-adapter-value" } },
    { compat: { routing: "untrusted" } },
    { samplingParams: { model: "other" } },
    { unsupported: "value" },
    { type: "unknown" },
  ])(
    "rejects the entire listing when a row has incompatible fields: %j",
    async (patch) => {
      const model = fixture();
      respond([model, { ...model, id: "invalid-entry", ...patch }]);
      await expect(fetchPiCatalog("openai-codex")).rejects.toThrow(
        "Invalid pi model catalog",
      );
    },
  );
  it("rejects duplicate ids", async () => {
    const model = fixture();
    respond([model, model]);
    await expect(fetchPiCatalog("openai-codex")).rejects.toThrow(
      "Invalid pi model catalog",
    );
  });
  it("accepts only a conditional 304 and never sends a malformed validator", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response(null, { status: 304 }));
    vi.stubGlobal("fetch", fetch);
    await expect(fetchPiCatalog("google", "*")).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    await expect(fetchPiCatalog("google")).rejects.toThrow();
    expect(await fetchPiCatalog("google", '"validated"')).toEqual({
      unchanged: true,
    });
  });
  it.each([404, 501])("distinguishes unsupported HTTP %s", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("response details", { status })),
    );
    await expect(fetchPiCatalog("google")).rejects.toBeInstanceOf(
      PiCatalogUnsupportedError,
    );
  });
  it("hides raw JSON, transport errors and rejection bodies", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error("private network detail"))
      .mockResolvedValueOnce(new Response("private JSON"))
      .mockResolvedValueOnce(new Response("private body", { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 3; i++)
      await expect(fetchPiCatalog("google")).rejects.not.toThrow(/private/);
  });
  it("rejects invalid UTF-8 even in an unused field", async () => {
    const body = new TextEncoder().encode('{"models":[],"note":"?"}');
    body[body.indexOf(0x3f)] = 0xff;
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body)));
    await expect(fetchPiCatalog("openai")).rejects.toThrow(
      "Invalid pi model catalog",
    );
  });

  it("rejects oversized bodies and unsafe returned validators", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(oversizedBody(2 * 1024 * 1024))),
    );
    await expect(fetchPiCatalog("openai")).rejects.toThrow(
      "Invalid pi model catalog",
    );
    respond([], { etag: "*" });
    await expect(fetchPiCatalog("openai")).rejects.toThrow(
      "Invalid pi model catalog",
    );
  });
});
