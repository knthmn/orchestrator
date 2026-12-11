import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type {
  ModelConnectionKind,
  ModelConnectionVariant,
} from "@/definitions/modelConnection.defn";

const KIND_LABELS = {
  anthropic: msg`Anthropic subscription`,
  "anthropic-api": msg`Anthropic API key`,
  google: msg`Google Gemini API key`,
  openai: msg`ChatGPT subscription`,
  "openai-codex": msg`OpenAI Codex`,
  "github-copilot": msg`GitHub Copilot`,
  "kimi-coding": msg`Kimi Code`,
  minimax: msg`MiniMax coding plan (global)`,
  "minimax-cn": msg`MiniMax coding plan (China)`,
  zai: msg`Z.AI coding plan (global)`,
  "zai-coding-cn": msg`Z.AI coding plan (China)`,
  "qwen-token-plan-individual": msg`Qwen Token Plan (individual)`,
  "qwen-token-plan": msg`Qwen Token Plan (team and business)`,
  "qwen-token-plan-cn": msg`Qwen Token Plan (China)`,
  "opencode-go": msg`OpenCode Go`,
  "xiaomi-token-plan-cn": msg`Xiaomi MiMo Token Plan (China)`,
  "xiaomi-token-plan-ams": msg`Xiaomi MiMo Token Plan (Europe, Amsterdam)`,
  "xiaomi-token-plan-sgp": msg`Xiaomi MiMo Token Plan (Singapore)`,
  endpoint: msg`OpenAI-compatible endpoint`,
} as const satisfies Record<ModelConnectionKind, MessageDescriptor>;

const VARIANT_LABELS = {
  subscription: msg`Subscription`,
  apiKey: msg`API key`,
  codingPlan: msg`Coding plan`,
  global: msg`Global`,
  china: msg`China`,
  individual: msg`Individual`,
  standard: msg`Team and business`,
  amsterdam: msg`Europe (Amsterdam)`,
  singapore: msg`Singapore`,
  custom: msg`Custom`,
} as const satisfies Record<ModelConnectionVariant, MessageDescriptor>;

export function kindLabel(i18n: I18n, kind: ModelConnectionKind): string {
  return i18n._(KIND_LABELS[kind]);
}

export function variantLabel(
  i18n: I18n,
  variant: ModelConnectionVariant,
): string {
  return i18n._(VARIANT_LABELS[variant]);
}
