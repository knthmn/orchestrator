import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { AGENT_MESSAGE_MAX_LENGTH } from "@/definitions/agentSession.defn";
import { ExternalEvent } from "@/definitions/integration.defn";
import { SecretKey, SecretValue } from "@/definitions/secret.defn";

export const TRIGGER_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TRIGGER_NAME_MAX_LENGTH = 40;
export const TRIGGER_HANDLER_MAX_LENGTH = 100_000;
export const TRIGGER_HOSTS_MAX = 20;
export const TRIGGER_SECRETS_MAX = 20;
export const TRIGGER_TARGETS_MAX = 20;
export const TRIGGER_STATE_MAX_BYTES = 64 * 1024;
export const TRIGGER_MESSAGE_MAX_LENGTH = AGENT_MESSAGE_MAX_LENGTH;
export const HANDLER_CPU_LIMIT_MS = 1000;
export const HANDLER_WALL_LIMIT_MS = 30_000;
export const HANDLER_MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
export const HANDLER_FETCH_MAX = 20;
export const HANDLER_FETCH_BODY_MAX_BYTES = 5 * 1024 * 1024;
export const HANDLER_MESSAGES_MAX = 100;

export const WEBHOOKS_MAX = 100;
export const WEBHOOK_PURPOSE_MAX_LENGTH = 500;
export const WEBHOOK_BODY_DEFAULT_BYTES = 1024 * 1024;
export const WEBHOOK_BODY_MIN_BYTES = 1024;
export const WEBHOOK_BODY_MAX_BYTES = 10 * 1024 * 1024;
export const WEBHOOK_RATE_DEFAULT_PER_HOUR = 60;
export const WEBHOOK_RATE_MAX_PER_HOUR = 3600;
export const WEBHOOK_RESPONSE_BODY_MAX_BYTES = 1024 * 1024;
export const WEBHOOK_INPUT_BODY_MAX_CHARS = 20_000;

export const TriggerKind = z.enum(["schedule", "webhook"]);
export type TriggerKind = z.infer<typeof TriggerKind>;

export const TriggerResponse = z.object({
  status: z.number(),
  headers: z.array(z.tuple([z.string(), z.string()])),
  body: z.string(),
});
export type TriggerResponse = z.infer<typeof TriggerResponse>;

export const SigningSecretChoice = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("generate"), key: z.string().optional() }),
  z.object({ type: z.literal("user"), key: z.string().optional() }),
  z.object({
    type: z.literal("record"),
    key: z.string().optional(),
    value: z.string().min(1).max(8192),
  }),
  z.object({ type: z.literal("existing"), key: z.string().min(1) }),
  z.object({ type: z.literal("private"), value: SecretValue.optional() }),
]);
export type SigningSecretChoice = z.infer<typeof SigningSecretChoice>;

export const WebhookSigning = z.enum(["private", "shared", "none"]);
export type WebhookSigning = z.infer<typeof WebhookSigning>;

export const WebhookSigningState = z.enum(["set", "missing", "unsigned"]);
export type WebhookSigningState = z.infer<typeof WebhookSigningState>;

export const PrivateSecretPurpose = z.enum(["handler", "signing"]);
export type PrivateSecretPurpose = z.infer<typeof PrivateSecretPurpose>;

export const PrivateSecretDto = z.object({
  purpose: PrivateSecretPurpose,
  name: z.string(),
  setAt: z.date(),
});
export type PrivateSecretDto = z.infer<typeof PrivateSecretDto>;

export const PrivateSecretChanges = z.object({
  set: z
    .array(z.object({ name: SecretKey, value: SecretValue }))
    .max(TRIGGER_SECRETS_MAX)
    .refine(
      (secrets) =>
        new Set(secrets.map((secret) => secret.name)).size === secrets.length,
      "Names must be unique",
    )
    .default([]),
  remove: z.array(SecretKey).max(TRIGGER_SECRETS_MAX).default([]),
});
export type PrivateSecretChanges = z.infer<typeof PrivateSecretChanges>;

export const WebhookSettings = z.object({
  purpose: z.string().trim().max(WEBHOOK_PURPOSE_MAX_LENGTH),
  maxBodyBytes: z
    .number()
    .int()
    .min(WEBHOOK_BODY_MIN_BYTES)
    .max(WEBHOOK_BODY_MAX_BYTES),
  maxRequestsPerHour: z.number().int().min(1).max(WEBHOOK_RATE_MAX_PER_HOUR),
  signingSecret: SigningSecretChoice.optional(),
});
export type WebhookSettings = z.infer<typeof WebhookSettings>;

export const WebhookDto = z.object({
  url: z.string(),
  purpose: z.string(),
  signingSecretKey: z.string().nullable(),
  signing: WebhookSigning,
  signingState: WebhookSigningState,
  signingSecretDeleted: z.boolean(),
  maxBodyBytes: z.number(),
  maxRequestsPerHour: z.number(),
  requestCount: z.number(),
  lastRequestAt: z.date().nullable(),
});
export type WebhookDto = z.infer<typeof WebhookDto>;

export const TriggerId = z.uuid();
export type TriggerId = z.infer<typeof TriggerId>;

export const TriggerName = z
  .string()
  .trim()
  .max(TRIGGER_NAME_MAX_LENGTH)
  .regex(TRIGGER_NAME_PATTERN);
export type TriggerName = z.infer<typeof TriggerName>;

export const TriggerHost = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)*$/);

export const TriggerSchedule = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("once"),
    runAt: z.iso.datetime(),
    timeZone: z.string().min(1).max(100).optional(),
  }),
  z.object({
    type: z.literal("cron"),
    cron: z.string().trim().min(1).max(200),
    timeZone: z.string().min(1).max(100),
  }),
]);
export type TriggerSchedule = z.infer<typeof TriggerSchedule>;

export const TriggerCreator = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), userId: z.string(), name: z.string() }),
  z.object({ type: z.literal("agent"), agentId: z.string() }),
  z.object({ type: z.literal("integration"), integrationId: z.string() }),
]);
export type TriggerCreator = z.infer<typeof TriggerCreator>;

export const TriggerRunStatus = z.enum([
  "pending",
  "delivered",
  "empty",
  "skipped",
  "failed",
]);
export type TriggerRunStatus = z.infer<typeof TriggerRunStatus>;

export const TriggerMessage = z.object({
  to: z.string(),
  agentId: z.string().optional(),
  integrationId: z.string().optional(),
  text: z.string(),
  external: ExternalEvent.optional(),
});
export type TriggerMessage = z.infer<typeof TriggerMessage>;

export const TriggerLogEntry = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("fetch"),
    method: z.string(),
    url: z.string(),
    status: z.number().optional(),
    durationMs: z.number(),
    error: z.string().optional(),
  }),
  z.object({ type: z.literal("console"), text: z.string() }),
  z.object({
    type: z.literal("dropped"),
    to: z.string(),
    reason: z.enum(["archived", "not a target", "not found"]),
  }),
  z.object({
    type: z.literal("unknown sender"),
    externalUserId: z.string(),
    handle: z.string().optional(),
    objectRef: z.string(),
    lookup: z.enum(["no email", "no match", "failed"]).optional(),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("linked by email"),
    externalUserId: z.string(),
    name: z.string(),
  }),
  z.object({
    type: z.literal("email lookup failed"),
    externalUserId: z.string(),
    error: z.string(),
  }),
  z.object({ type: z.literal("not owned"), objectRef: z.string() }),
  z.object({ type: z.literal("no receiver"), objectRef: z.string() }),
  z.object({
    type: z.literal("no integration"),
    routingKey: z.string(),
    reason: z.enum(["no match", "not minted"]).optional(),
  }),
  z.object({ type: z.literal("secret left out"), key: z.string() }),
  z.object({
    type: z.literal("signing secret"),
    outcome: z.enum(["recorded", "already set", "not recorded in a test"]),
  }),
]);
export type TriggerLogEntry = z.infer<typeof TriggerLogEntry>;

export const TriggerTargetDto = z.object({
  agentId: AgentId,
  address: z.string(),
  name: z.string(),
  archived: z.boolean(),
});
export type TriggerTargetDto = z.infer<typeof TriggerTargetDto>;

export const TriggerDto = z.object({
  id: TriggerId,
  owner: TriggerTargetDto.nullable(),
  name: z.string(),
  kind: TriggerKind,
  schedule: TriggerSchedule.nullable(),
  webhook: WebhookDto.nullable(),
  targets: z.array(TriggerTargetDto),
  message: z.string().nullable(),
  handler: z.string().nullable(),
  allowedHosts: z.array(z.string()),
  secretKeys: z.array(z.string()),
  unusableKeys: z.array(z.string()),
  privateSecrets: z.array(PrivateSecretDto),
  state: z.unknown(),
  paused: z.boolean(),
  failing: z.boolean(),
  done: z.boolean(),
  nextRunAt: z.date().nullable(),
  lastRunAt: z.date().nullable(),
  lastRunStatus: TriggerRunStatus.nullable(),
  lastRunError: z.string().nullable(),
  createdBy: TriggerCreator,
  createdAt: z.date(),
});
export type TriggerDto = z.infer<typeof TriggerDto>;

export const TriggerListDto = z.object({ triggers: z.array(TriggerDto) });
export type TriggerListDto = z.infer<typeof TriggerListDto>;

export const TriggerRef = z.object({ triggerId: TriggerId });
export type TriggerRef = z.infer<typeof TriggerRef>;

const TriggerFields = z.object({
  name: TriggerName,
  kind: TriggerKind,
  schedule: TriggerSchedule.nullable(),
  webhook: WebhookSettings.nullable(),
  targetIds: z.array(AgentId).min(1).max(TRIGGER_TARGETS_MAX),
  message: z.string().trim().max(TRIGGER_MESSAGE_MAX_LENGTH).nullable(),
  handler: z.string().max(TRIGGER_HANDLER_MAX_LENGTH).nullable(),
  allowedHosts: z.array(TriggerHost).max(TRIGGER_HOSTS_MAX),
  secretKeys: z.array(SecretKey).max(TRIGGER_SECRETS_MAX),
  privateSecrets: PrivateSecretChanges.optional(),
});

export const TriggerCreateInput = TriggerFields.extend({
  paused: z.boolean().optional(),
});
export type TriggerCreateInput = z.infer<typeof TriggerCreateInput>;

export const TriggerUpdateInput = TriggerRef.extend(
  TriggerFields.omit({ kind: true }).partial().shape,
);
export type TriggerUpdateInput = z.infer<typeof TriggerUpdateInput>;

export const TriggerTestInput = TriggerRef.extend({
  handler: z.string().max(TRIGGER_HANDLER_MAX_LENGTH).optional(),
  targetIds: z.array(AgentId).min(1).max(TRIGGER_TARGETS_MAX).optional(),
  allowedHosts: z.array(TriggerHost).max(TRIGGER_HOSTS_MAX).optional(),
  requestId: z.uuid().optional(),
});
export type TriggerTestInput = z.infer<typeof TriggerTestInput>;

export const TriggerRunDto = z.object({
  id: z.string(),
  status: TriggerRunStatus,
  event: z.unknown(),
  messages: z.array(TriggerMessage),
  newState: z.unknown(),
  error: z.string().nullable(),
  log: z.array(TriggerLogEntry),
  response: TriggerResponse.nullable(),
  startedAt: z.date(),
  finishedAt: z.date().nullable(),
});
export type TriggerRunDto = z.infer<typeof TriggerRunDto>;

export const TriggerRunRef = z.object({ runId: z.uuid() });
export type TriggerRunRef = z.infer<typeof TriggerRunRef>;

export const TriggerRunCursor = z.object({
  startedAt: z.date(),
  id: z.uuid(),
});
export type TriggerRunCursor = z.infer<typeof TriggerRunCursor>;

export const TriggerRunListDto = z.object({
  runs: z.array(TriggerRunDto),
  nextCursor: TriggerRunCursor.nullable(),
});
export type TriggerRunListDto = z.infer<typeof TriggerRunListDto>;

export const TriggerRunsQuery = TriggerRef.extend({
  before: TriggerRunCursor.optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
export type TriggerRunsQuery = z.input<typeof TriggerRunsQuery>;

export const TriggerTestDto = z.object({
  messages: z.array(TriggerMessage),
  response: TriggerResponse.nullable(),
  newState: z.unknown(),
  error: z.string().nullable(),
  log: z.array(TriggerLogEntry),
});
export type TriggerTestDto = z.infer<typeof TriggerTestDto>;

export const WebhookRequestDto = z.object({
  id: z.string(),
  receivedAt: z.date(),
  method: z.string(),
  query: z.string(),
  headers: z.array(z.tuple([z.string(), z.string()])),
  bodySize: z.number(),
  bodyText: z.string(),
  bodyCut: z.boolean(),
  runStatus: TriggerRunStatus.nullable(),
  runId: z.string().nullable(),
});
export type WebhookRequestDto = z.infer<typeof WebhookRequestDto>;

export const WebhookRequestCursor = z.object({
  receivedAt: z.date(),
  id: z.uuid(),
});
export type WebhookRequestCursor = z.infer<typeof WebhookRequestCursor>;

export const WebhookRequestListDto = z.object({
  requests: z.array(WebhookRequestDto),
  nextCursor: WebhookRequestCursor.nullable(),
});
export type WebhookRequestListDto = z.infer<typeof WebhookRequestListDto>;

export const WebhookRequestsQuery = TriggerRef.extend({
  before: WebhookRequestCursor.optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
export type WebhookRequestsQuery = z.input<typeof WebhookRequestsQuery>;

export const TRIGGER_HISTORY_PAGE_SIZE = 20;

export const TriggerHistoryEntryDto = z.object({
  id: z.string(),
  at: z.date(),
  run: TriggerRunDto.nullable(),
  request: WebhookRequestDto.nullable(),
});
export type TriggerHistoryEntryDto = z.infer<typeof TriggerHistoryEntryDto>;

export const TriggerHistoryDto = z.object({
  entries: z.array(TriggerHistoryEntryDto),
  total: z.number(),
});
export type TriggerHistoryDto = z.infer<typeof TriggerHistoryDto>;

export const TriggerHistoryQuery = TriggerRef.extend({
  results: z.array(TriggerRunStatus).optional(),
  page: z.number().int().min(1).max(1_000_000).default(1),
});
export type TriggerHistoryQuery = z.input<typeof TriggerHistoryQuery>;
