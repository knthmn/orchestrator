import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  formatUserAgent,
  getSupportedThinkingLevels,
  normalizeContext,
} from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  retainReferences,
  type CatalogSnapshot,
} from "@/server/models/catalogSnapshot";
import {
  ClaudeCatalogMissingCliError,
  ClaudeCatalogUnsupportedError,
  fetchClaudeCatalog,
  type ClaudeCatalog,
} from "@/server/models/claudeCatalog";
import { claudeCodeProvider } from "@/server/models/claudeCodeProvider";

const SPEC = { id: "conn-aaaaaaaaaaaa", name: "A" } as const;
const OTHER = { id: "conn-bbbbbbbbbbbb", name: "B" } as const;
const resolvedModel = "claude-fable-5-2";
const listed = {
  displayName: "New model",
  description: "",
  value: "preview",
  resolvedModel,
  supportsEffort: true,
  supportsAdaptiveThinking: true,
  supportedEffortLevels: ["high"],
};
const roots: string[] = [];

const request = vi.fn<typeof globalThis.fetch>();
beforeEach(() => {
  request.mockReset().mockRejectedValue(new Error("Offline"));
  vi.stubGlobal("fetch", request);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function setup(models: unknown, other?: unknown) {
  const root = await mkdtemp(join(tmpdir(), "catalog-fixture-"));
  roots.push(root);
  const command = join(root, "claude.mjs");
  await writeFile(
    join(root, "catalog.json"),
    JSON.stringify({ [SPEC.id]: models, [OTHER.id]: other }),
  );
  await writeFile(
    command,
    String.raw`#!/usr/bin/env node
import { readFileSync, appendFileSync } from "node:fs";
import { basename } from "node:path";
import { createInterface } from "node:readline";
const id = basename(process.env.CLAUDE_CONFIG_DIR);
appendFileSync(new URL("starts",import.meta.url), "start\n");
if (process.env.CLAUDE_CODE_OAUTH_TOKEN !== "fixture-token-"+id || process.env.CATALOG_PRIVATE_FIXTURE) process.exit(3);
if (process.argv.includes("auth")) {console.log('{"loggedIn":true}');process.exit(0);}
if (process.cwd() !== process.env.CLAUDE_CONFIG_DIR+"/workspace") process.exit(3);
const data = JSON.parse(readFileSync(new URL("catalog.json",import.meta.url)))[id];
let init;
for await (const line of createInterface({ input:process.stdin })) {
  const frame = JSON.parse(line);
  if (frame.type === "control_request" && frame.request.subtype === "initialize") {
    if (data === "fail") {console.error("private fixture: "+process.env.CLAUDE_CODE_OAUTH_TOKEN);process.exit(2);}
    init = frame.request_id;
  } else if (init) {
    if (frame.type !== "user" || frame.shouldQuery !== false) process.exit(4);
    console.log(JSON.stringify({type:"result",num_turns:0}));
    console.log(JSON.stringify({type:"control_response",response:{request_id:init,subtype:"success",response:data === "unsupported" ? {} : {models:data}}}));
  } else {
    const setting = process.argv[process.argv.indexOf("--settings")+1];
    const extra = JSON.parse(JSON.parse(readFileSync(setting)).env.CLAUDE_CODE_EXTRA_BODY);
    appendFileSync(new URL("requests",import.meta.url), JSON.stringify({id,route:process.argv[process.argv.indexOf("--model")+1],extra})+"\n");
    console.log(JSON.stringify({type:"assistant", error:"access_denied",message:{content:[{type:"text",text:"Fixture access denied"}]}}));
    console.log(JSON.stringify({type:"result",subtype:"error",is_error:true}));
  }
}`,
    { mode: 0o700 },
  );
  return { root, runtime: { command, configRoot: root } };
}

function token(id: string) {
  return `fixture-token-${id}`;
}

describe("Claude Code CLI catalog", () => {
  it("uses only CLI-listed live models and keeps verified routes through metadata outages", async () => {
    const bundled = getBuiltinModels("anthropic").find(
      (m) => m.id === resolvedModel,
    );
    if (!bundled) throw new Error("Missing fixture");
    const id = "claude-test-new";
    const live = {
      ...bundled,
      id,
      input: ["text"],
      cost: { ...bundled.cost, input: 22 },
      contextWindow: 320000,
      maxTokens: 16000,
    };
    const { runtime } = await setup([
      { ...listed, resolvedModel: id },
      { ...listed, value: "second" },
    ]);
    request.mockResolvedValueOnce(
      Response.json([
        live,
        { ...live, id: "not-listed" },
        { ...live, id: resolvedModel, baseUrl: "https://example.invalid" },
      ]),
    );
    const refresh = () => fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
    const first = await refresh();
    expect(request).toHaveBeenCalledExactlyOnceWith(
      new URL(
        "https://pi.dev/api/models/providers/anthropic?types=chat%2Cimage%2Cclassifier",
      ),
      {
        credentials: "omit",
        redirect: "error",
        headers: {
          accept: "application/json",
          "user-agent": formatUserAgent(),
        },
        signal: expect.any(AbortSignal) as unknown,
      },
    );
    expect(first.models).toMatchObject([
      {
        id,
        input: live.input,
        cost: live.cost,
        contextWindow: live.contextWindow,
        maxTokens: live.maxTokens,
        baseUrl: "process://claude-code",
        provider: SPEC.id,
      },
      { id: resolvedModel, cost: bundled.cost },
    ]);
    expect(first.routes[id]).toMatchObject({
      value: "preview",
      resolvedModel: id,
      efforts: ["high"],
    });
    expect(first.models.map(getSupportedThinkingLevels)).toEqual([
      ["high"],
      ["high"],
    ]);
    const spec = { ...SPEC, kind: "anthropic" } as const;
    const reassigned = await setup([
      { ...listed, resolvedModel: "replacement" },
    ]);
    const blocked: CatalogSnapshot = {
      ...(await fetchClaudeCatalog(SPEC, reassigned.runtime, token(SPEC.id))),
      checkedAt: "",
      etag: null,
      version: null,
      retained: {},
    };
    retainReferences(spec, first, blocked, [], [id]);
    const previous = blocked.retained[SPEC.id];
    if (!previous) throw new Error("Missing retained model");
    expect(previous.routes[id]?.unavailable).toBe(true);
    const next: CatalogSnapshot = {
      ...(await refresh()),
      checkedAt: "",
      etag: null,
      version: null,
      retained: {},
    };
    expect(next.incomplete).toEqual([id]);
    expect(next.models.map((m) => m.id)).toEqual([resolvedModel]);
    retainReferences(spec, previous, next, [], [id]);
    expect(next.retained[SPEC.id]).toEqual({
      models: [first.models[0]],
      routes: { [id]: first.routes[id] },
    });
  });
  it("prefers valid undated live values but rejects duplicate ids and incompatible capabilities", async () => {
    const bundled = getBuiltinModels("anthropic").find(
      (m) => m.id === resolvedModel,
    );
    if (!bundled) throw new Error("Missing fixture");
    const live = { ...bundled, maxTokens: 12345 };
    const { runtime } = await setup([
      listed,
      {
        ...listed,
        value: "other",
        resolvedModel: "unknown",
        supportsAdaptiveThinking: false,
      },
    ]);
    request
      .mockResolvedValueOnce(
        Response.json({
          [resolvedModel]: live,
          unknown: { ...live, id: "unknown" },
          broken: null,
        }),
      )
      .mockResolvedValueOnce(Response.json([live, live]));
    const first = await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
    expect(first.models).toMatchObject([
      { id: resolvedModel, maxTokens: 12345 },
    ]);
    expect(first.incomplete).toEqual(["unknown"]);
    const second = await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
    expect(second.models).toMatchObject([
      { id: resolvedModel, maxTokens: bundled.maxTokens },
    ]);
  });
  it("runs only initialization with the selected config and credentials and restores isolated transport routes", async () => {
    vi.stubEnv("CATALOG_PRIVATE_FIXTURE", "not inherited");
    const { root, runtime } = await setup(
      [listed, { ...listed, value: "unknown", resolvedModel: "unverified" }],
      [{ ...listed, value: "canary", supportedEffortLevels: ["medium"] }],
    );
    const [a, b] = await Promise.all(
      [SPEC, OTHER].map((spec) =>
        fetchClaudeCatalog(spec, runtime, token(spec.id)),
      ),
    );
    if (!a || !b) throw new Error("Missing fixture catalog");
    expect(a.incomplete).toEqual(["unverified"]);
    expect(a.models.map((m) => m.id)).toEqual([resolvedModel]);
    expect(a.models.map(getSupportedThinkingLevels)).toEqual([["high"]]);
    expect(b.models.map(getSupportedThinkingLevels)).toEqual([["medium"]]);
    await expect(readFile(join(root, "requests"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    for (const [spec, catalog, reasoning] of [
      [SPEC, a, "high"],
      [OTHER, b, "medium"],
    ] as const) {
      const restored = JSON.parse(JSON.stringify(catalog)) as ClaudeCatalog;
      const provider = claudeCodeProvider(
        spec.id,
        spec.name,
        runtime,
        restored,
      );
      const model = provider.getModels()[0];
      if (!model) throw new Error("Missing fixture model");
      const context = normalizeContext({
        messages: [{ role: "user", content: "fixture", timestamp: 1 }],
      });
      const call = (level: "medium" | "high") =>
        provider
          .streamSimple(model, context, {
            reasoning: level,
            apiKey: token(spec.id),
          })
          .result();
      expect((await call(reasoning)).errorMessage).toContain(
        "Fixture access denied",
      );
      expect(
        (await call(reasoning === "high" ? "medium" : "high")).errorMessage,
      ).toContain("not supported");
    }
    const requests = (await readFile(join(root, "requests"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(requests).toMatchObject([
      {
        id: SPEC.id,
        route: "preview",
        extra: { output_config: { effort: "high" } },
      },
      {
        id: OTHER.id,
        route: "canary",
        extra: { output_config: { effort: "medium" } },
      },
    ]);
  });
  it("preserves the exact CLI value when its new resolved identity has incomplete metadata", async () => {
    const { root, runtime } = await setup([
      { ...listed, value: resolvedModel },
    ]);
    const before = await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
    expect(before.routes[resolvedModel]?.value).toBe(resolvedModel);
    await writeFile(
      join(root, "catalog.json"),
      JSON.stringify({
        [SPEC.id]: [
          {
            ...listed,
            value: resolvedModel,
            resolvedModel: "unverified-successor",
          },
        ],
      }),
    );
    const after = await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
    expect(after).toMatchObject({
      models: [],
      routes: {},
      incomplete: ["unverified-successor"],
      incompleteValues: [resolvedModel],
    });
  });
  it("preserves distinct native aliases for the same resolved model", async () => {
    const { runtime } = await setup([
      { ...listed, value: "preview[1m]" },
      listed,
      { ...listed, value: "default" },
    ]);
    const catalog = await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
    expect(catalog.models.map((model) => model.name)).toEqual([
      "Claude Fable 5.2 (preview[1m])",
      "Claude Fable 5.2 (preview)",
      "Claude Fable 5.2 (default)",
    ]);
    expect(catalog.routes).toMatchObject({
      [resolvedModel]: { value: "preview" },
      "preview[1m]": { value: "preview[1m]" },
      default: { value: "default", resolvedModel },
    });
  });
  it.each(["preview", "default"])(
    "refuses a retained %s alias reassigned to a different model",
    async (value) => {
      const { runtime, root } = await setup([{ ...listed, value }]);
      const before = await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
      await writeFile(
        join(root, "catalog.json"),
        JSON.stringify({
          [SPEC.id]: [{ ...listed, value, resolvedModel: "claude-opus-5-5" }],
        }),
      );
      const after = await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id));
      expect(Object.values(after.routes)).toMatchObject([
        { value, resolvedModel: "claude-opus-5-5" },
      ]);
      const id = value === "default" ? value : resolvedModel;
      const starts = await readFile(join(root, "starts"), "utf8");
      const old = before.routes[id];
      if (!old) throw new Error("Missing fixture route");
      for (const routes of [
        { [id]: { ...old, unavailable: true as const } },
        {},
      ]) {
        const provider = claudeCodeProvider(SPEC.id, SPEC.name, runtime, {
          models: before.models,
          routes,
        });
        const retained = provider.getModels()[0];
        if (!retained) throw new Error("Missing retained model");
        const result = await provider
          .streamSimple(
            retained,
            normalizeContext({
              messages: [{ role: "user", content: "fixture", timestamp: 1 }],
            }),
            { reasoning: "high", apiKey: token(SPEC.id) },
          )
          .result();
        expect(result).toMatchObject({
          stopReason: "error",
          errorMessage:
            "No verified Claude Code route for this model on this connection.",
        });
      }
      expect(await readFile(join(root, "starts"), "utf8")).toBe(starts);
      await expect(readFile(join(root, "requests"))).rejects.toMatchObject({
        code: "ENOENT",
      });
    },
  );
  it("distinguishes empty, unsupported, failed and unsigned discovery without leaking CLI diagnostics", async () => {
    const { runtime } = await setup(
      [{ type: "embedding", id: "indexer" }],
      "unsupported",
    );
    expect(
      await fetchClaudeCatalog(SPEC, runtime, token(SPEC.id)),
    ).toMatchObject({ models: [], incomplete: [], routes: {} });
    await expect(
      fetchClaudeCatalog(OTHER, runtime, token(OTHER.id)),
    ).rejects.toThrow(ClaudeCatalogUnsupportedError);
    await expect(fetchClaudeCatalog(SPEC, runtime, "")).rejects.toThrow(
      "Sign in",
    );
    await expect(
      fetchClaudeCatalog(
        SPEC,
        { ...runtime, command: join(runtime.configRoot, "absent") },
        token(SPEC.id),
      ),
    ).rejects.toThrow(ClaudeCatalogMissingCliError);
    const failed = await setup("fail");
    await expect(
      fetchClaudeCatalog(SPEC, failed.runtime, token(SPEC.id)),
    ).rejects.toThrow(/^Claude Code catalog request failed\.$/u);
  });
  it.each([
    { value: "--model" },
    { resolvedModel: "https://example.invalid" },
    { value: "constructor" },
    { supportedEffortLevels: ["invented"] },
    { value: token(SPEC.id) },
    { baseUrl: "https://example.invalid" },
  ])("rejects unsafe and malformed updates atomically", async (patch) => {
    const { runtime } = await setup([
      listed,
      { ...listed, value: "second", ...patch },
    ]);
    await expect(
      fetchClaudeCatalog(SPEC, runtime, token(SPEC.id)),
    ).rejects.toThrow(/^Invalid Claude Code catalog\.$/u);
  });
});
