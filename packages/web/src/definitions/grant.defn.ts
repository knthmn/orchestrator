import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { ScopeActor, ScopeId } from "@/definitions/scope.defn";

export const GrantResourceKind = z.enum(["integration", "secret"]);
export type GrantResourceKind = z.infer<typeof GrantResourceKind>;

export const GrantLevel = z.enum(["native", "command"]);
export type GrantLevel = z.infer<typeof GrantLevel>;

export const GrantChange = z.enum([
  "granted",
  "level_changed",
  "revoked",
  "removed",
]);
export type GrantChange = z.infer<typeof GrantChange>;

export const AgentOrScopeRecipient = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), id: AgentId }),
  z.object({ kind: z.literal("scope"), id: ScopeId }),
]);
export type AgentOrScopeRecipient = z.infer<typeof AgentOrScopeRecipient>;

export const GrantRecipient = z.discriminatedUnion("kind", [
  ...AgentOrScopeRecipient.options,
  z.object({ kind: z.literal("trigger"), id: z.uuid() }),
]);
export type GrantRecipient = z.infer<typeof GrantRecipient>;

export const GrantRecipientRef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), id: z.string(), name: z.string() }),
  z.object({ kind: z.literal("scope"), id: z.string(), name: z.string() }),
  z.object({ kind: z.literal("trigger"), id: z.string(), name: z.string() }),
]);
export type GrantRecipientRef = z.infer<typeof GrantRecipientRef>;

export const GrantEventDto = z.object({
  id: z.uuid(),
  recipient: GrantRecipientRef,
  change: GrantChange,
  level: z.string().nullable(),
  actor: ScopeActor.nullable(),
  createdAt: z.date(),
});
export type GrantEventDto = z.infer<typeof GrantEventDto>;

export const GrantHistoryDto = z.object({
  events: z.array(GrantEventDto),
  hasMore: z.boolean(),
});
export type GrantHistoryDto = z.infer<typeof GrantHistoryDto>;

export const GrantHistoryPage = z.number().int().min(0).max(10_000).default(0);
