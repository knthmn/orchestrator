import { isDeepStrictEqual } from "node:util";

import {
  type Api,
  formatUserAgent,
  getClientVersion,
  type Model,
} from "@earendil-works/pi-ai";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/all";
import * as z from "zod";

import type { BuiltinConnectionKind } from "@/definitions/modelConnection.defn";
import { BUILTIN_SUPPLIERS } from "@/server/models/builtinSuppliers";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 2048;
const TokenLimit = z.int().positive().max(100_000_000);
const Rate = z.number().nonnegative().max(1_000_000);
const rates = { input: Rate, output: Rate, cacheRead: Rate, cacheWrite: Rate };
const Cost = z.strictObject({
  ...rates,
  imageOutput: Rate.optional(),
  tiers: z
    .array(z.strictObject({ ...rates, inputTokensAbove: TokenLimit }))
    .max(32)
    .refine(
      (tiers) =>
        new Set(tiers.map((t) => t.inputTokensAbove)).size === tiers.length,
    )
    .optional(),
});
const ThinkingLevel = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
const ChatModel = z
  .strictObject({
    type: z.literal("chat").optional(),
    id: z
      .string()
      .max(200)
      .regex(/^[a-z\d][a-z\d._-]*$/i)
      .refine((id) => !Object.hasOwn(Object.prototype, id)),
    name: z
      .string()
      .min(1)
      .max(200)
      .refine(
        (name) => name.trim() === name && !/[\p{C}\p{Zl}\p{Zp}]/u.test(name),
      ),
    provider: z.string(),
    api: z.string(),
    baseUrl: z.string(),
    headers: z.unknown().optional(),
    reasoning: z.boolean(),
    thinkingLevelMap: z
      .partialRecord(ThinkingLevel, z.string().min(1).max(32).nullable())
      .optional(),
    contextWindow: TokenLimit,
    maxTokens: TokenLimit,
    input: z
      .array(z.enum(["text", "image"]))
      .min(1)
      .max(2)
      .refine(
        (input) =>
          input.includes("text") && new Set(input).size === input.length,
      ),
    cost: Cost,
    inputLimits: z.unknown().optional(),
    promptCache: z.unknown().optional(),
    compat: z.unknown().optional(),
    samplingParams: z.unknown().optional(),
    samplingParamsByThinkingLevel: z.unknown().optional(),
  })
  .refine((model) => model.maxTokens <= model.contextWindow);

export class PiCatalogUnsupportedError extends Error {
  constructor() {
    super("Refresh not supported");
  }
}

class InvalidCatalog extends Error {
  constructor() {
    super("Invalid pi model catalog");
  }
}

function entries(body: unknown, partial: boolean): unknown[] {
  if (Array.isArray(body)) return body;
  if (typeof body !== "object" || body === null) throw new InvalidCatalog();
  if ("models" in body && Array.isArray(body.models)) return body.models;
  const rows: [string, unknown][] = Object.entries(body);
  if (!rows.length) throw new InvalidCatalog();
  return rows.map(([id, row]) => {
    if (typeof row === "object" && row !== null && "id" in row && row.id === id)
      return row;
    if (partial) return null;
    throw new InvalidCatalog();
  });
}

function validatedModel(
  value: unknown,
  provider: string,
  bundled: readonly Model<Api>[],
): Model<Api> {
  const parsed = ChatModel.safeParse(value);
  if (!parsed.success) throw new InvalidCatalog();
  const row = parsed.data;
  if (row.provider !== provider) throw new InvalidCatalog();
  const routes = bundled.filter(
    (m) =>
      m.api === row.api &&
      m.baseUrl === row.baseUrl &&
      isDeepStrictEqual(row.headers, m.headers),
  );
  const route = routes[0];
  if (!route) throw new InvalidCatalog();
  if (row.thinkingLevelMap) {
    const supportedValues = new Set(
      routes.flatMap((m) => Object.values(m.thinkingLevelMap ?? {})),
    );
    if (
      Object.values(row.thinkingLevelMap).some(
        (value) => value !== null && !supportedValues.has(value),
      )
    )
      throw new InvalidCatalog();
  }
  const model: Model<Api> = {
    type: "chat",
    id: row.id,
    name: row.name,
    input: row.input,
    reasoning: row.reasoning,
    cost: row.cost,
    contextWindow: row.contextWindow,
    maxTokens: row.maxTokens,
    provider,
    api: route.api,
    baseUrl: route.baseUrl,
    ...(route.headers && { headers: route.headers }),
    ...(row.thinkingLevelMap && { thinkingLevelMap: row.thinkingLevelMap }),
  };
  for (const key of [
    "compat",
    "inputLimits",
    "promptCache",
    "samplingParams",
    "samplingParamsByThinkingLevel",
  ] as const) {
    if (row[key] === undefined) continue;
    const local = routes.find((m) => isDeepStrictEqual(m[key], row[key]));
    if (!local) throw new InvalidCatalog();
    Object.assign(model, { [key]: local[key] });
  }
  return model;
}

function validatedModels(
  kind: BuiltinConnectionKind,
  body: unknown,
  newer: boolean,
  partial: boolean,
): Model<Api>[] {
  const supplier = BUILTIN_SUPPLIERS[kind];
  const bundled = supplier.factory().getModels();
  const models = new Map<string, Model<Api>>();
  const seen = new Set<string>();
  const rows = entries(body, partial);
  if (rows.length > MAX_ROWS) throw new InvalidCatalog();
  for (const value of rows) {
    if (
      typeof value === "object" &&
      value !== null &&
      "type" in value &&
      (value.type === "image" || value.type === "classifier")
    )
      continue;
    if (
      typeof value === "object" &&
      value !== null &&
      "id" in value &&
      typeof value.id === "string"
    ) {
      if (seen.has(value.id)) {
        if (!partial) throw new InvalidCatalog();
        models.delete(value.id);
        continue;
      }
      seen.add(value.id);
    }
    try {
      const model = validatedModel(value, supplier.nativeId, bundled);
      models.set(
        model.id,
        (!newer && bundled.find((m) => m.id === model.id)) || model,
      );
    } catch (error) {
      if (!partial || !(error instanceof InvalidCatalog)) throw error;
    }
  }
  return [...models.values()];
}

async function readBody(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new InvalidCatalog();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new InvalidCatalog();
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    ) as unknown;
  } catch {
    throw new InvalidCatalog();
  }
}

const ETAG = /^(?:W\/)?"[\x21\x23-\x7e]{0,200}"$/;

function compatibleVersion(minimum: string | null): boolean {
  if (minimum === null) return true;
  if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(minimum)) return false;
  return (
    getClientVersion().localeCompare(minimum, "en", { numeric: true }) >= 0
  );
}

type CatalogResult =
  | { unchanged: true }
  | { unchanged: false; models: Model<Api>[]; etag?: string; version?: string };

export async function fetchPiCatalog(
  kind: BuiltinConnectionKind,
  etag?: string,
): Promise<CatalogResult> {
  return requestCatalog(kind, etag, "supplier");
}

export async function fetchClaudeMetadata(): Promise<Map<string, Model<Api>>> {
  const catalog = await requestCatalog(
    "anthropic-api",
    undefined,
    "claude",
  ).catch(() => undefined);
  return new Map(
    catalog && !catalog.unchanged
      ? catalog.models.map((model) => [model.id, model])
      : [],
  );
}

async function requestCatalog(
  kind: BuiltinConnectionKind,
  etag: string | undefined,
  mode: "supplier" | "claude",
): Promise<CatalogResult> {
  try {
    if (etag !== undefined && !ETAG.test(etag)) throw new InvalidCatalog();
    const supplier = BUILTIN_SUPPLIERS[kind];
    const url = new URL(
      `/api/models/providers/${encodeURIComponent(supplier.nativeId)}`,
      "https://pi.dev",
    );
    url.searchParams.set("types", "chat,image,classifier");
    const response = await fetch(url, {
      headers: {
        accept: "application/json",
        "user-agent": formatUserAgent(),
        ...(etag !== undefined && { "if-none-match": etag }),
      },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 304 && etag !== undefined)
        return { unchanged: true };
      if (response.status === 404 || response.status === 501)
        throw new PiCatalogUnsupportedError();
      throw new InvalidCatalog();
    }
    if (
      !compatibleVersion(
        response.headers.get("x-pi-model-catalog-minimum-version"),
      )
    ) {
      await response.body?.cancel();
      throw new InvalidCatalog();
    }
    const body = await readBody(response);
    const lastModified = Date.parse(
      response.headers.get("last-modified") ?? "",
    );
    const generated = getBuiltinModelDataGeneratedAt();
    const models = validatedModels(
      kind,
      body,
      mode === "claude" || generated === undefined || lastModified > generated,
      mode === "claude",
    );
    const validator = response.headers.get("etag");
    const revision = response.headers.get("x-pi-model-catalog-revision");
    if (validator !== null && !ETAG.test(validator)) throw new InvalidCatalog();
    if (
      revision !== null &&
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(revision)
    )
      throw new InvalidCatalog();
    return {
      unchanged: false,
      models,
      ...(validator !== null && { etag: validator }),
      ...(revision !== null && { version: revision }),
    };
  } catch (error) {
    if (
      error instanceof PiCatalogUnsupportedError ||
      error instanceof InvalidCatalog
    )
      throw error;
    throw new Error("Pi model catalog request failed");
  }
}
