import type { Api, Model, OAuthAuth, Provider } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { githubCopilotProvider } from "@earendil-works/pi-ai/providers/github-copilot";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { kimiCodingProvider } from "@earendil-works/pi-ai/providers/kimi-coding";
import { minimaxProvider } from "@earendil-works/pi-ai/providers/minimax";
import { minimaxCnProvider } from "@earendil-works/pi-ai/providers/minimax-cn";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { qwenTokenPlanProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan";
import { qwenTokenPlanCnProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan-cn";
import { qwenTokenPlanIndividualProvider } from "@earendil-works/pi-ai/providers/qwen-token-plan-individual";
import { xiaomiTokenPlanAmsProvider } from "@earendil-works/pi-ai/providers/xiaomi-token-plan-ams";
import { xiaomiTokenPlanCnProvider } from "@earendil-works/pi-ai/providers/xiaomi-token-plan-cn";
import { xiaomiTokenPlanSgpProvider } from "@earendil-works/pi-ai/providers/xiaomi-token-plan-sgp";
import { zaiProvider } from "@earendil-works/pi-ai/providers/zai";
import { zaiCodingCnProvider } from "@earendil-works/pi-ai/providers/zai-coding-cn";

import type {
  BuiltinConnectionKind,
  OAuthConnectionKind,
} from "@/definitions/modelConnection.defn";
import { anthropicSubscriptionOAuth } from "@/server/vendor/pi-claude-code/factory";

export type BuiltinSupplier = {
  nativeId: string;
  factory: () => Provider;
  testModels: readonly string[];
};

const QWEN_TEST_MODELS = ["qwen3.8-flash", "qwen3.6-flash"];
const XIAOMI_TEST_MODELS = ["mimo-v2.6-flash"];
const ZAI_TEST_MODELS = ["glm-5.3-flash"];
const MINIMAX_TEST_MODELS = ["MiniMax-M3.1-Flash"];

export const BUILTIN_SUPPLIERS = {
  "anthropic-api": {
    nativeId: "anthropic",
    factory: anthropicProvider,
    testModels: ["claude-haiku-5-5", "claude-haiku-4-5"],
  },
  google: {
    nativeId: "google",
    factory: googleProvider,
    testModels: ["gemini-flash-lite-latest", "gemini-2.5-flash-lite"],
  },
  openai: {
    nativeId: "openai",
    factory: openaiProvider,
    testModels: ["gpt-5.4-mini", "gpt-5-mini"],
  },
  "openai-codex": {
    nativeId: "openai-codex",
    factory: openaiCodexProvider,
    testModels: ["gpt-6.2-sol", "gpt-6.1-sol"],
  },
  "github-copilot": {
    nativeId: "github-copilot",
    factory: githubCopilotProvider,
    testModels: ["gpt-5.4-nano", "claude-haiku-4.5"],
  },
  "kimi-coding": {
    nativeId: "kimi-coding",
    factory: kimiCodingProvider,
    testModels: ["kimi-for-coding"],
  },
  minimax: {
    nativeId: "minimax",
    factory: minimaxProvider,
    testModels: MINIMAX_TEST_MODELS,
  },
  "minimax-cn": {
    nativeId: "minimax-cn",
    factory: minimaxCnProvider,
    testModels: MINIMAX_TEST_MODELS,
  },
  zai: { nativeId: "zai", factory: zaiProvider, testModels: ZAI_TEST_MODELS },
  "zai-coding-cn": {
    nativeId: "zai-coding-cn",
    factory: zaiCodingCnProvider,
    testModels: ZAI_TEST_MODELS,
  },
  "qwen-token-plan-individual": {
    nativeId: "qwen-token-plan-individual",
    factory: qwenTokenPlanIndividualProvider,
    testModels: QWEN_TEST_MODELS,
  },
  "qwen-token-plan": {
    nativeId: "qwen-token-plan",
    factory: qwenTokenPlanProvider,
    testModels: QWEN_TEST_MODELS,
  },
  "qwen-token-plan-cn": {
    nativeId: "qwen-token-plan-cn",
    factory: qwenTokenPlanCnProvider,
    testModels: QWEN_TEST_MODELS,
  },
  "opencode-go": {
    nativeId: "opencode-go",
    factory: opencodeGoProvider,
    testModels: ["qwen3.8-flash", "deepseek-v4.1-flash"],
  },
  "xiaomi-token-plan-cn": {
    nativeId: "xiaomi-token-plan-cn",
    factory: xiaomiTokenPlanCnProvider,
    testModels: XIAOMI_TEST_MODELS,
  },
  "xiaomi-token-plan-ams": {
    nativeId: "xiaomi-token-plan-ams",
    factory: xiaomiTokenPlanAmsProvider,
    testModels: XIAOMI_TEST_MODELS,
  },
  "xiaomi-token-plan-sgp": {
    nativeId: "xiaomi-token-plan-sgp",
    factory: xiaomiTokenPlanSgpProvider,
    testModels: XIAOMI_TEST_MODELS,
  },
} as const satisfies Record<BuiltinConnectionKind, BuiltinSupplier>;

const SUBSCRIPTION_TEST_MODELS = ["claude-haiku-5-5"];

export function testModelIds(
  kind: BuiltinConnectionKind | "anthropic" | "endpoint",
): readonly string[] {
  if (kind === "anthropic") return SUBSCRIPTION_TEST_MODELS;
  if (kind === "endpoint") return [];
  return BUILTIN_SUPPLIERS[kind].testModels;
}

export function pickTestModel(
  models: readonly Model<Api>[],
  preferred: readonly string[],
): Model<Api> | undefined {
  for (const id of preferred) {
    const model = models.find((candidate) => candidate.id === id);
    if (model !== undefined) return model;
  }
  let cheapest: Model<Api> | undefined;
  for (const model of models) {
    const price = model.cost.input + model.cost.output;
    if (price <= 0) continue;
    if (
      cheapest === undefined ||
      price < cheapest.cost.input + cheapest.cost.output
    ) {
      cheapest = model;
    }
  }
  return cheapest ?? models[0];
}

export function oauthFor(kind: OAuthConnectionKind): OAuthAuth {
  if (kind === "anthropic") return anthropicSubscriptionOAuth();
  const oauth = BUILTIN_SUPPLIERS[kind].factory().auth.oauth;
  if (oauth === undefined) {
    throw new Error(`The ${kind} supplier has no OAuth sign-in`);
  }
  return oauth;
}
