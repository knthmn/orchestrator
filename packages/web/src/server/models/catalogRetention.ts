import {
  type Api,
  getSupportedThinkingLevels,
  type Model,
} from "@earendil-works/pi-ai";

import type { ThinkingLevel } from "@/definitions/modelConnection.defn";

function completionsThinking(
  model: Model<"openai-completions">,
  level: ThinkingLevel,
) {
  const { compat } = model;
  const mapped = model.thinkingLevelMap?.[level];
  const zai =
    model.provider === "zai" ||
    model.provider === "zai-coding-cn" ||
    model.baseUrl.includes("api.z.ai") ||
    model.baseUrl.includes("open.bigmodel.cn");
  const format = compat?.thinkingFormat ?? (zai ? "zai" : undefined);
  const effort = level === "off" ? mapped : (mapped ?? level);
  if (format === "openrouter" || format === "string-thinking") {
    return JSON.stringify([format, effort ?? "none"]);
  }
  if (format === "qwen-chat-template") return format;
  if (
    level === "off" &&
    (format === "zai" ||
      format === "deepseek" ||
      format === "qwen" ||
      format === "together")
  )
    return format;
  if (format === "chat-template")
    return JSON.stringify([format, effort, compat?.chatTemplateKwargs]);
  const emitsEffort =
    compat?.supportsReasoningEffort ??
    (zai ? false : [model.provider, model.baseUrl]);
  return JSON.stringify([
    format,
    emitsEffort,
    emitsEffort === false && format !== "baseten" ? undefined : effort,
  ]);
}

function nativeThinking(model: Model<Api>, level: ThinkingLevel) {
  const mapped = model.thinkingLevelMap?.[level];
  switch (model.api) {
    case "openai-codex-responses":
    case "openai-responses":
      return level === "off" && model.provider === "github-copilot"
        ? undefined
        : (mapped ?? (level === "off" ? "none" : level));
    case "openai-completions":
      return completionsThinking(model as Model<"openai-completions">, level);
    case "google-generative-ai":
      return level === "off" ? "off" : (mapped?.toLowerCase() ?? level);
    case "anthropic-messages":
      if (level === "off") return "off";
      if (
        !model.compat ||
        !("forceAdaptiveThinking" in model.compat) ||
        !model.compat.forceAdaptiveThinking
      )
        return `budget:${level}`;
      return mapped ?? (level === "minimal" ? "low" : level);
    case "claude-code-stream-json":
      return level === "minimal" ? "low" : level;
    default:
      return mapped;
  }
}

export function reconcileCatalog(
  previous: readonly Model<Api>[],
  incoming: readonly Model<Api>[],
  bundled: readonly Model<Api>[],
  references: Map<string, Set<ThinkingLevel>>,
): { models: Model<Api>[]; retained: string[] } {
  const effective = new Map(bundled.map((model) => [model.id, model]));
  for (const model of incoming) effective.set(model.id, model);
  const retained: string[] = [];
  for (const model of previous) {
    const configured = references.get(model.id);
    if (configured === undefined) continue;
    const next = effective.get(model.id);
    if (next !== undefined) {
      const before = getSupportedThinkingLevels(model);
      const after = getSupportedThinkingLevels(next);
      if (
        !(configured.size === 0 ? before : [...configured]).some(
          (level) =>
            before.includes(level) &&
            (!after.includes(level) ||
              nativeThinking(model, level) !== nativeThinking(next, level)),
        )
      )
        continue;
    }
    effective.set(model.id, model);
    retained.push(model.id);
  }
  return { models: [...effective.values()], retained };
}
