import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { Api, Model } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import * as z from "zod";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import {
  claudeConfigDir,
  type ClaudeCodeRuntime,
} from "@/server/models/claudeCodeProvider";
import { fetchClaudeMetadata } from "@/server/models/piCatalog";
import {
  ClaudeDiscoveryError,
  discoverClaudeModels,
  inheritedEnvironment,
} from "@/server/vendor/pi-claude-code/claude-cli";
import {
  API_ID,
  type ClaudeCatalogRoute,
} from "@/server/vendor/pi-claude-code/model-catalog";
export {
  getBundledClaudeCatalogRoutes,
  type ClaudeCatalogRoute,
} from "@/server/vendor/pi-claude-code/model-catalog";

export {
  ClaudeCatalogMissingCliError,
  ClaudeCatalogUnsupportedError,
} from "@/server/vendor/pi-claude-code/claude-cli";

export type ClaudeCatalog = {
  models: Model<Api>[];
  incomplete: string[];
  incompleteValues?: string[];
  incompleteRoutes?: Pick<
    ClaudeCatalogRoute,
    "value" | "resolvedModel" | "adaptive" | "efforts"
  >[];
  routes: Record<string, ClaudeCatalogRoute>;
  version?: string;
};

const effortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
const identifier = z
  .string()
  .max(200)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\[1m\])?$/u)
  .refine(
    (value) => !Object.hasOwn(Object.prototype, value) && value !== "prototype",
  );
const nonChat = z.object({
  type: z.enum(["image", "classifier", "embedding", "audio", "video"]),
});
const rowSchema = z.object({
  type: z.literal("chat").optional(),
  value: identifier,
  resolvedModel: identifier.optional(),
  displayName: z.string().min(1).max(256),
  description: z.string().max(4096),
  supportsAdaptiveThinking: z.boolean().optional(),
  supportsEffort: z.boolean().optional(),
  supportedEffortLevels: z
    .array(z.enum(effortLevels))
    .max(effortLevels.length)
    .optional(),
  api: z.never().optional(),
  baseUrl: z.never().optional(),
  headers: z.never().optional(),
  env: z.never().optional(),
  command: z.never().optional(),
  compat: z.never().optional(),
});

function invalidCatalog(): Error {
  return new Error("Invalid Claude Code catalog.");
}

export async function fetchClaudeCatalog(
  spec: { id: ModelConnectionId; name: string },
  runtime: ClaudeCodeRuntime,
  token: string,
): Promise<ClaudeCatalog> {
  if (!token.trim())
    throw new Error("Sign in to this connection before refreshing.");
  const configDir = claudeConfigDir(runtime, spec.id);
  const cwd = join(configDir, "workspace");
  const result = await (async () => {
    try {
      await mkdir(cwd, { recursive: true, mode: 0o700 });
      return await discoverClaudeModels(
        {
          ...inheritedEnvironment(),
          PI_CLAUDE_CODE_COMMAND: runtime.command,
          PI_CLAUDE_CODE_CONFIG_DIR: configDir,
          CLAUDE_CODE_OAUTH_TOKEN: token,
        },
        cwd,
      );
    } catch (error) {
      if (error instanceof ClaudeDiscoveryError) throw error;
      throw new Error("Claude Code catalog request failed.");
    }
  })();
  const catalog: ClaudeCatalog = {
    models: [],
    incomplete: [],
    routes: {},
    ...(result.version === undefined ? {} : { version: result.version }),
  };
  if (result.models.length > 1000) throw invalidCatalog();
  const known = new Map(
    getBuiltinModels("anthropic").map((model) => [model.id, model]),
  );
  const rows = result.models.flatMap((raw) => {
    if (nonChat.safeParse(raw).success) return [];
    const row = rowSchema.safeParse(raw);
    if (!row.success) throw invalidCatalog();
    return [row.data];
  });
  const values = new Set(rows.map((row) => row.value));
  if (values.size !== rows.length) throw invalidCatalog();
  const live = rows.some((row) => row.resolvedModel)
    ? await fetchClaudeMetadata()
    : undefined;
  const canonicalRoutes = new Map<string, string>();
  for (const row of [...rows].sort(
    (a, b) => a.value.length - b.value.length || a.value.localeCompare(b.value),
  )) {
    if (
      row.value !== "default" &&
      row.resolvedModel &&
      !values.has(row.resolvedModel) &&
      !canonicalRoutes.has(row.resolvedModel)
    )
      canonicalRoutes.set(row.resolvedModel, row.value);
  }
  for (const row of rows) {
    const {
      value,
      resolvedModel,
      supportsAdaptiveThinking,
      supportsEffort,
      supportedEffortLevels,
    } = row;
    const id =
      resolvedModel && canonicalRoutes.get(resolvedModel) === value
        ? resolvedModel
        : value;
    if (
      id.includes(token) ||
      value.includes(token) ||
      resolvedModel?.includes(token)
    )
      throw invalidCatalog();
    const efforts = supportedEffortLevels ?? [];
    if (
      new Set(efforts).size !== efforts.length ||
      (supportsEffort === false && efforts.length > 0)
    )
      throw invalidCatalog();
    const adaptive = supportsAdaptiveThinking === true;
    const metadata = resolvedModel
      ? [live?.get(resolvedModel), known.get(resolvedModel)].find((model) => {
          if (!model) return false;
          const disabled = model.thinkingLevelMap?.off !== null;
          return (
            (disabled || adaptive) &&
            (efforts.length > 0 || (!supportsEffort && !adaptive && disabled))
          );
        })
      : undefined;
    if (!metadata || !resolvedModel) {
      catalog.incomplete.push(id);
      (catalog.incompleteValues ??= []).push(value);
      if (resolvedModel && (efforts.length || (!supportsEffort && !adaptive)))
        (catalog.incompleteRoutes ??= []).push({
          value,
          resolvedModel,
          adaptive,
          efforts,
        });
      continue;
    }
    const disabled = metadata.thinkingLevelMap?.off !== null;
    catalog.routes[id] = {
      value,
      resolvedModel,
      adaptive,
      disabled,
      nativeToolChanges:
        metadata.compat !== undefined &&
        "supportsMidConvoToolChanges" in metadata.compat &&
        metadata.compat.supportsMidConvoToolChanges === true,
      efforts,
    };
    catalog.models.push({
      api: API_ID,
      baseUrl: "process://claude-code",
      provider: spec.id,
      id,
      name:
        value === resolvedModel ? metadata.name : `${metadata.name} (${value})`,
      input: metadata.input,
      cost: metadata.cost,
      contextWindow: metadata.contextWindow,
      maxTokens: metadata.maxTokens,
      ...(metadata.inputLimits ? { inputLimits: metadata.inputLimits } : {}),
      reasoning: efforts.length > 0,
      thinkingLevelMap: {
        ...Object.fromEntries(
          effortLevels.map((level) => [
            level,
            efforts.includes(level) ? level : null,
          ]),
        ),
        minimal: null,
        ...(disabled ? {} : { off: null }),
      },
    });
  }
  return catalog;
}
