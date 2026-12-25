import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { SecretKey } from "@/definitions/secret.defn";
import {
  PrivateSecretChanges,
  SigningSecretChoice,
  TRIGGER_HANDLER_MAX_LENGTH,
  TRIGGER_HOSTS_MAX,
  TRIGGER_SECRETS_MAX,
  TRIGGER_TARGETS_MAX,
  TriggerCreateInput,
  TriggerHost,
  TriggerId,
  TriggerName,
  WebhookSettings,
} from "@/definitions/trigger.defn";

export const WEBHOOK_PROPOSALS_PER_AGENT_MAX = 20;
export const PROPOSAL_NOTE_MAX_LENGTH = 2000;
export const PROPOSED_SECRET_DESCRIPTION_MAX_LENGTH = 200;

export const HIDDEN_CHARACTER =
  /(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;

export const ProposedSecret = z.object({
  name: SecretKey,
  description: z
    .string()
    .trim()
    .max(PROPOSED_SECRET_DESCRIPTION_MAX_LENGTH)
    .default(""),
});
export type ProposedSecret = z.infer<typeof ProposedSecret>;

export const WebhookProposalConfig = WebhookSettings.omit({
  signingSecret: true,
}).extend({
  name: TriggerName,
  targetIds: z.array(AgentId).min(1).max(TRIGGER_TARGETS_MAX),
  handler: z.string().trim().min(1).max(TRIGGER_HANDLER_MAX_LENGTH),
  allowedHosts: z.array(TriggerHost).max(TRIGGER_HOSTS_MAX),
  secrets: z
    .array(ProposedSecret)
    .max(TRIGGER_SECRETS_MAX)
    .refine(
      (secrets) =>
        new Set(secrets.map((secret) => secret.name)).size === secrets.length,
      "Secret names must be unique",
    ),
  signingKey: z.boolean(),
});
export type WebhookProposalConfig = z.infer<typeof WebhookProposalConfig>;

export const WebhookProposalKind = z.enum(["new", "change", "takeover"]);
export type WebhookProposalKind = z.infer<typeof WebhookProposalKind>;

export const WebhookProposalStatus = z.enum([
  "pending",
  "approved",
  "rejected",
  "withdrawn",
  "closed",
]);
export type WebhookProposalStatus = z.infer<typeof WebhookProposalStatus>;

export const WebhookProposalDto = z.object({
  id: TriggerId,
  webhookId: TriggerId.nullable(),
  kind: WebhookProposalKind,
  status: WebhookProposalStatus,
  revision: z.number(),
  agentId: AgentId.nullable(),
  config: WebhookProposalConfig,
  outdated: z.boolean(),
  proposedAt: z.date(),
  decidedBy: z.string().nullable(),
  decidedAt: z.date().nullable(),
  note: z.string().nullable(),
});
export type WebhookProposalDto = z.infer<typeof WebhookProposalDto>;

export const WebhookToReviewDto = z.object({
  webhookId: TriggerId,
  name: z.string(),
  agentId: AgentId.nullable(),
  state: z.enum(["proposed", "change", "outdated", "unreviewed"]),
});
export type WebhookToReviewDto = z.infer<typeof WebhookToReviewDto>;

export const WebhookToReviewListDto = z.object({
  webhooks: z.array(WebhookToReviewDto),
});
export type WebhookToReviewListDto = z.infer<typeof WebhookToReviewListDto>;

export const WebhookReviewRef = z.object({ webhookId: TriggerId });
export type WebhookReviewRef = z.infer<typeof WebhookReviewRef>;

export const WebhookReviewDto = z.object({
  webhookName: z.string().nullable(),
  proposal: WebhookProposalDto.nullable(),
  approved: WebhookProposalDto.nullable(),
});
export type WebhookReviewDto = z.infer<typeof WebhookReviewDto>;

export const ProposalRevisionRef = z.object({
  proposalId: TriggerId,
  revision: z.number().int().min(1),
});
export type ProposalRevisionRef = z.infer<typeof ProposalRevisionRef>;

const WebhookFormFields = TriggerCreateInput.omit({
  kind: true,
  schedule: true,
  message: true,
}).extend({
  webhook: WebhookSettings,
  handler: z.string().max(TRIGGER_HANDLER_MAX_LENGTH),
});

export const ProposalActivateInput = WebhookFormFields.extend(
  ProposalRevisionRef.shape,
);
export type ProposalActivateInput = z.infer<typeof ProposalActivateInput>;

export const ProposalApproveInput = ProposalRevisionRef.extend({
  secretKeys: z.array(SecretKey).max(TRIGGER_SECRETS_MAX),
  privateSecrets: PrivateSecretChanges.shape.set,
  signingSecret: SigningSecretChoice.optional(),
});
export type ProposalApproveInput = z.infer<typeof ProposalApproveInput>;

export const ProposalRejectInput = ProposalRevisionRef.extend({
  note: z.string().trim().max(PROPOSAL_NOTE_MAX_LENGTH).default(""),
});
export type ProposalRejectInput = z.input<typeof ProposalRejectInput>;

export const ProposalTestInput = WebhookProposalConfig.pick({
  name: true,
  targetIds: true,
  allowedHosts: true,
}).extend({
  handler: z.string().max(TRIGGER_HANDLER_MAX_LENGTH),
  webhookId: TriggerId.optional(),
});
export type ProposalTestInput = z.infer<typeof ProposalTestInput>;

export const WebhookTakeOverInput = WebhookFormFields.omit({
  paused: true,
}).extend({ triggerId: TriggerId });
export type WebhookTakeOverInput = z.infer<typeof WebhookTakeOverInput>;
