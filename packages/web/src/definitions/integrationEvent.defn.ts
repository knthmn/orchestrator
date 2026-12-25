import * as z from "zod";

import { ExternalUser } from "@/definitions/integration.defn";
import { TriggerLogEntry, TriggerResponse } from "@/definitions/trigger.defn";

export const INTEGRATION_EVENTS_PAGE_SIZE = 20;
export const GMAIL_EVENT_RETENTION_MS = 30 * 24 * 60 * 60_000;

export const IntegrationEventOutcome = z.enum([
  "delivered",
  "skipped",
  "rejected",
  "failed",
  "pending",
  "ignored",
  "not recorded",
]);
export type IntegrationEventOutcome = z.infer<typeof IntegrationEventOutcome>;

export const REJECTED_REASONS = [
  "invalid signature",
  "stale signature",
  "no signing secret",
  "invalid body",
] as const;

export const IGNORED_REASONS = [
  "own action",
  "repeated",
  "unsupported",
  "ci status",
  "other workspace",
  "setup",
] as const;

export const InboundReason = z.enum([
  ...REJECTED_REASONS,
  ...IGNORED_REASONS,
  "unreadable",
]);
export type InboundReason = z.infer<typeof InboundReason>;

export const IntegrationEventReason = z.enum([
  ...InboundReason.options,
  "unknown sender",
  "failed sender check",
  "no event agent",
  "no owner",
  "agent archived",
  "agent missing",
  "no connection",
  "no app credential",
  "ci limit",
]);
export type IntegrationEventReason = z.infer<typeof IntegrationEventReason>;

export const IntegrationEventLookup = z.enum([
  "no email",
  "no match",
  "failed",
]);
export type IntegrationEventLookup = z.infer<typeof IntegrationEventLookup>;

export type InboundDetails = {
  externalUser?: ExternalUser;
  objectRef?: string;
  objectLabel?: string;
  reason?: InboundReason;
  routedIntegrationId?: string;
};

export const WebhookRefusalReason = z.enum([
  "paused",
  "rate limit",
  "too large",
]);
export type WebhookRefusalReason = z.infer<typeof WebhookRefusalReason>;

export const IntegrationEventDto = z.object({
  id: z.string(),
  receivedAt: z.date(),
  sender: ExternalUser.nullable(),
  personEmail: z.string().nullable(),
  objectRef: z.string().nullable(),
  objectLabel: z.string().nullable(),
  ciCommit: z.string().nullable(),
  outcome: IntegrationEventOutcome,
  reason: IntegrationEventReason.nullable(),
  lookup: IntegrationEventLookup.nullable(),
  error: z.string().nullable(),
  agentIds: z.array(z.string()),
  routedThrough: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type IntegrationEventDto = z.infer<typeof IntegrationEventDto>;

export const INTEGRATION_EVENT_SORT_KEYS = [
  "time",
  "sender",
  "object",
  "outcome",
] as const;

export const IntegrationEventsInput = z.object({
  integrationId: z.uuid(),
  page: z.number().int().min(1).max(1_000_000).default(1),
  search: z.string().trim().max(200).default(""),
  outcomes: z.array(IntegrationEventOutcome).default([]),
  sort: z.enum(INTEGRATION_EVENT_SORT_KEYS).default("time"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});
export type IntegrationEventsInput = z.infer<typeof IntegrationEventsInput>;

export const IntegrationEventsPage = z.object({
  events: z.array(IntegrationEventDto),
  total: z.number().int(),
  lastRefusal: z
    .object({ at: z.date(), reason: WebhookRefusalReason })
    .nullable(),
  recordedSince: z.date().nullable(),
});
export type IntegrationEventsPage = z.infer<typeof IntegrationEventsPage>;

export const IntegrationEventRef = z.object({
  integrationId: z.uuid(),
  eventId: z.string().min(1).max(200),
});
export type IntegrationEventRef = z.infer<typeof IntegrationEventRef>;

export const IntegrationEventDetailsDto = IntegrationEventDto.extend({
  response: TriggerResponse.nullable(),
  log: z.array(TriggerLogEntry),
  ciSummary: z.string().nullable(),
});
export type IntegrationEventDetailsDto = z.infer<
  typeof IntegrationEventDetailsDto
>;
