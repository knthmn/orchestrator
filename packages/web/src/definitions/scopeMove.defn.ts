import * as z from "zod";

import { ScopeId, ScopeRef } from "./scope.defn";

export const ScopeDestination = ScopeRef.extend({ parentId: ScopeId });
export type ScopeDestination = z.infer<typeof ScopeDestination>;

export const ScopeMoveInput = ScopeDestination.extend({
  review: z.string().length(64),
  releaseClaims: z.boolean(),
});
export type ScopeMoveInput = z.infer<typeof ScopeMoveInput>;

export const ScopeEffect = z.object({
  kind: z.enum([
    "manager",
    "revivedManager",
    "eligible",
    "default",
    "instructions",
    "skill",
    "memory",
    "secret",
    "grant",
    "native",
    "command",
    "source",
    "claim",
    "receiver",
    "installation",
    "target",
    "triggerGrant",
    "agentGrant",
    "delegation",
    "connection",
    "release",
    "pending",
  ]),
  scopeId: ScopeId,
  agentId: z.uuid().optional(),
  label: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  integrationId: z.uuid().optional(),
  triggerId: z.uuid().optional(),
  connectionName: z.string().optional(),
});
export type ScopeEffect = z.infer<typeof ScopeEffect>;

export const ScopeMovePreview = z.object({
  review: z.string(),
  previousId: ScopeId,
  destination: z.object({ id: ScopeId, slug: z.string(), name: z.string() }),
  scopes: z.array(
    z.object({ id: ScopeId, name: z.string(), slug: z.string() }),
  ),
  agents: z.array(
    z.object({
      id: z.uuid(),
      scopeId: ScopeId,
      name: z.string(),
      archived: z.boolean(),
    }),
  ),
  changes: z.array(ScopeEffect),
  blockers: z.array(ScopeEffect),
  releases: z.array(ScopeEffect),
});
export type ScopeMovePreview = z.infer<typeof ScopeMovePreview>;
