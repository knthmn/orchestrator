import * as z from "zod";

export const CONNECTIONS_PER_KIND_MAX = 20;
export const CONNECTION_NAME_MAX_LENGTH = 60;
export const ENDPOINT_MODELS_MAX = 200;
export const ENDPOINT_CONTEXT_WINDOW_MIN = 1024;
export const ENDPOINT_CONTEXT_WINDOW_MAX = 10_000_000;
export const ENDPOINT_DEFAULT_CONTEXT_WINDOW = 32_768;
export const ENDPOINT_DEFAULT_MAX_TOKENS = 8192;
export const ENDPOINT_MODEL_ID_MAX_LENGTH = 200;
const ENDPOINT_MODEL_NAME_MAX_LENGTH = 200;
const ENDPOINT_KEY_MAX_LENGTH = 10_000;
// bearer:disable javascript_lang_hardcoded_secret
export const ENDPOINT_KEYLESS_API_KEY = "unused";
export const SIGN_IN_TIMEOUT_MS = 15 * 60 * 1000;

export const PROVIDER_KEY_MAX_LENGTH = 10_000;
export const SIGN_IN_ANSWER_MAX_LENGTH = 10_000;

export const OAuthConnectionKind = z.enum([
  "anthropic",
  "openai",
  "openai-codex",
  "github-copilot",
  "kimi-coding",
]);
export type OAuthConnectionKind = z.infer<typeof OAuthConnectionKind>;

export const ProviderKeyConnectionKind = z.enum([
  "anthropic-api",
  "google",
  "kimi-coding",
  "minimax",
  "minimax-cn",
  "zai",
  "zai-coding-cn",
  "qwen-token-plan-individual",
  "qwen-token-plan",
  "qwen-token-plan-cn",
  "opencode-go",
  "xiaomi-token-plan-cn",
  "xiaomi-token-plan-ams",
  "xiaomi-token-plan-sgp",
]);
export type ProviderKeyConnectionKind = z.infer<
  typeof ProviderKeyConnectionKind
>;

export const BuiltinConnectionKind = z.enum([
  "anthropic-api",
  "google",
  "openai",
  "openai-codex",
  "github-copilot",
  "kimi-coding",
  "minimax",
  "minimax-cn",
  "zai",
  "zai-coding-cn",
  "qwen-token-plan-individual",
  "qwen-token-plan",
  "qwen-token-plan-cn",
  "opencode-go",
  "xiaomi-token-plan-cn",
  "xiaomi-token-plan-ams",
  "xiaomi-token-plan-sgp",
]);
export type BuiltinConnectionKind = z.infer<typeof BuiltinConnectionKind>;

export const ModelConnectionKind = z.enum([
  "anthropic",
  "endpoint",
  ...BuiltinConnectionKind.options,
]);
export type ModelConnectionKind = z.infer<typeof ModelConnectionKind>;

export const ModelConnectionAuthMethod = z.enum(["oauth", "apiKey"]);
export type ModelConnectionAuthMethod = z.infer<
  typeof ModelConnectionAuthMethod
>;

export const ModelSupplier = z.enum([
  "anthropic",
  "google",
  "openai",
  "openaiCodex",
  "githubCopilot",
  "kimi",
  "minimax",
  "zai",
  "qwen",
  "opencodeGo",
  "xiaomi",
  "endpoint",
]);
export type ModelSupplier = z.infer<typeof ModelSupplier>;

export const ModelConnectionVariant = z.enum([
  "subscription",
  "apiKey",
  "codingPlan",
  "global",
  "china",
  "individual",
  "standard",
  "amsterdam",
  "singapore",
  "custom",
]);
export type ModelConnectionVariant = z.infer<typeof ModelConnectionVariant>;

export type ModelConnectionEditor = "subscription" | "providerKey" | "endpoint";

export type ModelSupplierInfo = {
  brand: string;
};

export const MODEL_SUPPLIERS = {
  anthropic: { brand: "Anthropic" },
  google: { brand: "Google Gemini" },
  openai: { brand: "ChatGPT" },
  openaiCodex: { brand: "OpenAI Codex" },
  githubCopilot: { brand: "GitHub Copilot" },
  kimi: { brand: "Kimi Code" },
  minimax: { brand: "MiniMax" },
  zai: { brand: "Z.AI" },
  qwen: { brand: "Qwen Token Plan" },
  opencodeGo: { brand: "OpenCode Go" },
  xiaomi: { brand: "Xiaomi MiMo Token Plan" },
  endpoint: { brand: "OpenAI-compatible" },
} as const satisfies Record<ModelSupplier, ModelSupplierInfo>;

export type ModelConnectionKindInfo = {
  supplier: ModelSupplier;
  variant: ModelConnectionVariant;
  authMethods: readonly ModelConnectionAuthMethod[];
  defaultAuthMethod: ModelConnectionAuthMethod;
  editor: ModelConnectionEditor;
  requiresClaudeCode: boolean;
};

const oauthOnly = {
  authMethods: ["oauth"],
  defaultAuthMethod: "oauth",
  editor: "subscription",
  requiresClaudeCode: false,
} as const;

const planKey = {
  authMethods: ["apiKey"],
  defaultAuthMethod: "apiKey",
  editor: "providerKey",
  requiresClaudeCode: false,
} as const;

export const MODEL_CONNECTION_KINDS = {
  anthropic: {
    ...oauthOnly,
    supplier: "anthropic",
    variant: "subscription",
    requiresClaudeCode: true,
  },
  "anthropic-api": {
    ...planKey,
    supplier: "anthropic",
    variant: "apiKey",
  },
  google: {
    ...planKey,
    supplier: "google",
    variant: "apiKey",
  },
  openai: { ...oauthOnly, supplier: "openai", variant: "subscription" },
  "openai-codex": {
    ...oauthOnly,
    supplier: "openaiCodex",
    variant: "subscription",
  },
  "github-copilot": {
    ...oauthOnly,
    supplier: "githubCopilot",
    variant: "subscription",
  },
  "kimi-coding": {
    ...oauthOnly,
    authMethods: ["oauth", "apiKey"],
    supplier: "kimi",
    variant: "codingPlan",
  },
  minimax: { ...planKey, supplier: "minimax", variant: "global" },
  "minimax-cn": { ...planKey, supplier: "minimax", variant: "china" },
  zai: { ...planKey, supplier: "zai", variant: "global" },
  "zai-coding-cn": { ...planKey, supplier: "zai", variant: "china" },
  "qwen-token-plan-individual": {
    ...planKey,
    supplier: "qwen",
    variant: "individual",
  },
  "qwen-token-plan": { ...planKey, supplier: "qwen", variant: "standard" },
  "qwen-token-plan-cn": { ...planKey, supplier: "qwen", variant: "china" },
  "opencode-go": { ...planKey, supplier: "opencodeGo", variant: "codingPlan" },
  "xiaomi-token-plan-cn": { ...planKey, supplier: "xiaomi", variant: "china" },
  "xiaomi-token-plan-ams": {
    ...planKey,
    supplier: "xiaomi",
    variant: "amsterdam",
  },
  "xiaomi-token-plan-sgp": {
    ...planKey,
    supplier: "xiaomi",
    variant: "singapore",
  },
  endpoint: {
    authMethods: ["apiKey"],
    defaultAuthMethod: "apiKey",
    editor: "endpoint",
    supplier: "endpoint",
    variant: "custom",
    requiresClaudeCode: false,
  },
} as const satisfies Record<ModelConnectionKind, ModelConnectionKindInfo>;

export function isOAuthConnectionKind(
  kind: ModelConnectionKind,
): kind is OAuthConnectionKind {
  return OAuthConnectionKind.safeParse(kind).success;
}

export function isProviderKeyConnectionKind(
  kind: ModelConnectionKind,
): kind is ProviderKeyConnectionKind {
  return ProviderKeyConnectionKind.safeParse(kind).success;
}

export const ModelConnectionId = z.templateLiteral([
  "conn-",
  z.string().regex(/^[a-z0-9]{12}$/),
]);
export type ModelConnectionId = z.infer<typeof ModelConnectionId>;

export const ModelConnectionName = z
  .string()
  .trim()
  .min(1)
  .max(CONNECTION_NAME_MAX_LENGTH);

export const EndpointBaseUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === "" &&
      !value.includes("?") &&
      !value.includes("#")
    );
  })
  .transform((value) => value.replace(/\/+$/, ""));

export const EndpointModel = z
  .object({
    id: z.string().trim().min(1).max(ENDPOINT_MODEL_ID_MAX_LENGTH),
    name: z.string().trim().min(1).max(ENDPOINT_MODEL_NAME_MAX_LENGTH),
    contextWindow: z
      .int()
      .min(ENDPOINT_CONTEXT_WINDOW_MIN)
      .max(ENDPOINT_CONTEXT_WINDOW_MAX),
    maxTokens: z.int().min(1).max(ENDPOINT_CONTEXT_WINDOW_MAX),
    images: z.boolean(),
    reasoning: z.boolean(),
  })
  .refine((model) => model.maxTokens <= model.contextWindow, {
    path: ["maxTokens"],
  });
export type EndpointModel = z.infer<typeof EndpointModel>;

export const EndpointModels = z
  .array(EndpointModel)
  .min(1)
  .max(ENDPOINT_MODELS_MAX)
  .refine(
    (models) => new Set(models.map((model) => model.id)).size === models.length,
  );

export const EndpointConfig = z.object({
  baseUrl: EndpointBaseUrl,
  models: EndpointModels,
});
export type EndpointConfig = z.infer<typeof EndpointConfig>;

export const EndpointKey = z
  .string()
  .trim()
  .min(1)
  .max(ENDPOINT_KEY_MAX_LENGTH);

export const EndpointTestInput = EndpointConfig.extend({
  id: ModelConnectionId.optional(),
  key: EndpointKey.optional(),
  clearKey: z.boolean().optional(),
});
export type EndpointTestInput = z.infer<typeof EndpointTestInput>;

export const ModelConnectionCapacityWeight = z.number().positive();
export type ModelConnectionCapacityWeight = z.infer<
  typeof ModelConnectionCapacityWeight
>;

export const EndpointSaveInput = EndpointConfig.extend({
  id: ModelConnectionId.optional(),
  name: ModelConnectionName,
  capacityWeight: ModelConnectionCapacityWeight.optional(),
  key: EndpointKey.optional(),
  clearKey: z.boolean().optional(),
});
export type EndpointSaveInput = z.infer<typeof EndpointSaveInput>;

export const EndpointModelListInput = z.object({
  id: ModelConnectionId.optional(),
  baseUrl: EndpointBaseUrl,
  key: EndpointKey.optional(),
  clearKey: z.boolean().optional(),
});
export type EndpointModelListInput = z.infer<typeof EndpointModelListInput>;

export const EndpointModelListDto = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), ids: z.array(z.string()) }),
  z.object({
    ok: z.literal(false),
    reason: z.enum([
      "httpStatus",
      "timeout",
      "unreachable",
      "tooLarge",
      "invalid",
    ]),
    detail: z.string().nullable(),
  }),
]);
export type EndpointModelListDto = z.infer<typeof EndpointModelListDto>;

export const ModelConnectionStatus = z.enum([
  "signedIn",
  "keyStored",
  "noKey",
  "authenticationRequired",
  "credentialUnreadable",
]);
export type ModelConnectionStatus = z.infer<typeof ModelConnectionStatus>;

export const ThinkingLevel = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ThinkingLevel = z.infer<typeof ThinkingLevel>;

export const ModelDto = z.object({
  id: z.string(),
  name: z.string(),
  thinkingLevels: z.array(ThinkingLevel),
});
export type ModelDto = z.infer<typeof ModelDto>;

export const ModelCatalogStatus = z.object({
  source: z.enum(["pi", "claude"]),
  checkedAt: z.string().nullable(),
  version: z.string().nullable(),
  incomplete: z.array(z.string()),
  retained: z.array(z.string()),
  empty: z.boolean(),
  error: z.enum(["failed", "unsupported", "signIn", "missingCli"]).nullable(),
});
export type ModelCatalogStatus = z.infer<typeof ModelCatalogStatus>;

export const ModelConnectionDto = z.object({
  id: ModelConnectionId,
  kind: ModelConnectionKind,
  name: z.string(),
  capacityWeight: ModelConnectionCapacityWeight,
  status: ModelConnectionStatus,
  credential: ModelConnectionAuthMethod.nullable(),
  endpoint: EndpointConfig.nullable(),
  models: z.array(ModelDto),
  catalog: ModelCatalogStatus.optional(),
});
export type ModelConnectionDto = z.infer<typeof ModelConnectionDto>;

export const ClaudeCodeStatusDto = z.object({
  found: z.boolean(),
  version: z.string().nullable(),
});
export type ClaudeCodeStatusDto = z.infer<typeof ClaudeCodeStatusDto>;

export const ModelConnectionListDto = z.object({
  connections: z.array(ModelConnectionDto),
  claudeCode: ClaudeCodeStatusDto,
});
export type ModelConnectionListDto = z.infer<typeof ModelConnectionListDto>;

export const ModelConnectionRef = z.object({ id: ModelConnectionId });
export type ModelConnectionRef = z.infer<typeof ModelConnectionRef>;

export const ModelConnectionRenameInput = z.object({
  id: ModelConnectionId,
  name: ModelConnectionName,
  capacityWeight: ModelConnectionCapacityWeight.optional(),
});
export type ModelConnectionRenameInput = z.infer<
  typeof ModelConnectionRenameInput
>;

export const ModelConnectionTestDto = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    model: z.string(),
    durationMs: z.number(),
  }),
  z.object({
    ok: z.literal(false),
    model: z.string().nullable(),
    reason: z.enum(["noModel", "failed"]),
    detail: z.string().nullable(),
  }),
]);
export type ModelConnectionTestDto = z.infer<typeof ModelConnectionTestDto>;

export const ProviderKey = z
  .string()
  .trim()
  .min(1)
  .max(PROVIDER_KEY_MAX_LENGTH);

export const ProviderKeySaveInput = z
  .object({
    id: ModelConnectionId.optional(),
    kind: ProviderKeyConnectionKind,
    name: ModelConnectionName,
    capacityWeight: ModelConnectionCapacityWeight.optional(),
    key: ProviderKey.optional(),
  })
  .refine((input) => input.id !== undefined || input.key !== undefined, {
    path: ["key"],
  });
export type ProviderKeySaveInput = z.infer<typeof ProviderKeySaveInput>;

export const SubscriptionSignInInput = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create"),
    kind: OAuthConnectionKind,
    name: ModelConnectionName,
    capacityWeight: ModelConnectionCapacityWeight.optional(),
  }),
  z.object({ mode: z.literal("replace"), id: ModelConnectionId }),
]);
export type SubscriptionSignInInput = z.infer<typeof SubscriptionSignInInput>;

const ChatGptRedirectUrl = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.origin === "http://127.0.0.1:1455" &&
    url.pathname === "/auth/callback" &&
    ["code", "state", "client_id"].every((key) =>
      Boolean(url.searchParams.get(key)?.trim()),
    )
  );
});

const CodexRedirectUrl = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    (url.origin === "http://localhost:1455" ||
      url.origin === "http://127.0.0.1:1455") &&
    url.username === "" &&
    url.password === "" &&
    url.pathname === "/auth/callback" &&
    ["code", "state"].every((key) => Boolean(url.searchParams.get(key)?.trim()))
  );
});

export function signInRedirectSchema(kind: OAuthConnectionKind) {
  if (kind === "openai") return ChatGptRedirectUrl;
  if (kind === "openai-codex") return CodexRedirectUrl;
  return undefined;
}

export const SignInPromptType = z.enum([
  "text",
  "secret",
  "select",
  "manualCode",
]);
export type SignInPromptType = z.infer<typeof SignInPromptType>;

export const SignInPromptOption = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().nullable(),
});
export type SignInPromptOption = z.infer<typeof SignInPromptOption>;

export const SignInFailureReason = z.enum([
  "cancelled",
  "failed",
  "duplicateName",
  "tooMany",
  "notFound",
  "busy",
]);
export type SignInFailureReason = z.infer<typeof SignInFailureReason>;

export const SubscriptionSignInEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("started"),
    flowId: z.string(),
    kind: OAuthConnectionKind,
  }),
  z.object({
    type: z.literal("authUrl"),
    url: z.string(),
    instructions: z.string().nullable(),
  }),
  z.object({
    type: z.literal("deviceCode"),
    userCode: z.string(),
    verificationUri: z.string(),
    expiresInSeconds: z.number().nullable(),
  }),
  z.object({
    type: z.literal("prompt"),
    promptId: z.string(),
    promptType: SignInPromptType,
    message: z.string(),
    placeholder: z.string().nullable(),
    options: z.array(SignInPromptOption).nullable(),
    allowEmpty: z.boolean(),
  }),
  z.object({ type: z.literal("promptClosed"), promptId: z.string() }),
  z.object({
    type: z.literal("info"),
    message: z.string(),
    links: z.array(z.object({ url: z.string(), label: z.string().nullable() })),
  }),
  z.object({ type: z.literal("progress"), message: z.string().nullable() }),
  z.object({ type: z.literal("done"), id: ModelConnectionId }),
  z.object({
    type: z.literal("failed"),
    reason: SignInFailureReason,
    detail: z.string().nullable(),
  }),
]);
export type SubscriptionSignInEvent = z.infer<typeof SubscriptionSignInEvent>;

export const SubscriptionSignInAnswerInput = z.object({
  flowId: z.string().min(1).max(100),
  promptId: z.string().min(1).max(100),
  value: z.string().trim().max(SIGN_IN_ANSWER_MAX_LENGTH),
});
export type SubscriptionSignInAnswerInput = z.infer<
  typeof SubscriptionSignInAnswerInput
>;
