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

export const ModelConnectionKind = z.enum(["anthropic", "endpoint"]);
export type ModelConnectionKind = z.infer<typeof ModelConnectionKind>;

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

export const EndpointSaveInput = EndpointConfig.extend({
  id: ModelConnectionId.optional(),
  name: ModelConnectionName,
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

export const ModelConnectionDto = z.object({
  id: ModelConnectionId,
  kind: ModelConnectionKind,
  name: z.string(),
  status: ModelConnectionStatus,
  endpoint: EndpointConfig.nullable(),
  models: z.array(ModelDto),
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

export const SubscriptionSignInInput = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create"),
    name: ModelConnectionName,
  }),
  z.object({ mode: z.literal("replace"), id: ModelConnectionId }),
]);
export type SubscriptionSignInInput = z.infer<typeof SubscriptionSignInInput>;

export const SubscriptionSignInEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("started"), flowId: z.string() }),
  z.object({ type: z.literal("authUrl"), url: z.string() }),
  z.object({ type: z.literal("codeRequested") }),
  z.object({ type: z.literal("progress") }),
  z.object({ type: z.literal("done"), id: ModelConnectionId }),
  z.object({
    type: z.literal("failed"),
    reason: z.enum([
      "cancelled",
      "failed",
      "duplicateName",
      "tooMany",
      "notFound",
    ]),
    detail: z.string().nullable(),
  }),
]);
export type SubscriptionSignInEvent = z.infer<typeof SubscriptionSignInEvent>;

export const SubscriptionSignInAnswerInput = z.object({
  flowId: z.string().min(1).max(100),
  code: z.string().trim().min(1).max(10_000),
});
export type SubscriptionSignInAnswerInput = z.infer<
  typeof SubscriptionSignInAnswerInput
>;
