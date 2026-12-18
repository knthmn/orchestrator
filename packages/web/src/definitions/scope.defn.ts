import * as z from "zod";

export const SCOPE_NAME_MAX_LENGTH = 60;
export const SCOPE_INSTRUCTIONS_MAX_LENGTH = 4000;

export const SCOPE_COLORS = [
  "gray",
  "violet",
  "pink",
  "teal",
  "olive",
  "sand",
] as const;
export const ScopeColor = z.enum(SCOPE_COLORS);
export type ScopeColor = z.infer<typeof ScopeColor>;

export function nextScopeColor(used: readonly ScopeColor[]): ScopeColor {
  const counts = new Map<ScopeColor, number>(
    SCOPE_COLORS.map((color) => [color, 0]),
  );
  for (const color of used) counts.set(color, (counts.get(color) ?? 0) + 1);
  const choices = SCOPE_COLORS.filter((color) => color !== "gray");
  return choices.reduce((best, color) =>
    (counts.get(color) ?? 0) < (counts.get(best) ?? 0) ? color : best,
  );
}

export const ScopeId = z.uuid();
export type ScopeId = z.infer<typeof ScopeId>;

const ScopeName = z
  .string()
  .trim()
  .min(1)
  .max(SCOPE_NAME_MAX_LENGTH)
  .regex(/^[^\r\n]*$/);

export const ScopeDto = z.object({
  id: ScopeId,
  slug: z.string(),
  name: z.string(),
  color: ScopeColor,
  instructions: z.string(),
  trustPolicy: z.string(),
  createdAt: z.date(),
});
export type ScopeDto = z.infer<typeof ScopeDto>;

export const ScopeListDto = z.object({ scopes: z.array(ScopeDto) });
export type ScopeListDto = z.infer<typeof ScopeListDto>;

export const ScopeRef = z.object({ scopeId: ScopeId });
export type ScopeRef = z.infer<typeof ScopeRef>;

export const ScopeOwnedObjectsQuery = ScopeRef.extend({
  agentId: z.uuid().optional(),
});
export type ScopeOwnedObjectsQuery = z.infer<typeof ScopeOwnedObjectsQuery>;

export const ScopeCreateInput = z.object({
  name: ScopeName,
  color: ScopeColor.optional(),
});
export type ScopeCreateInput = z.infer<typeof ScopeCreateInput>;

export const ScopeUpdateInput = ScopeRef.extend({
  name: ScopeName.optional(),
  color: ScopeColor.optional(),
});
export type ScopeUpdateInput = z.infer<typeof ScopeUpdateInput>;

export const ScopeInstructions = z
  .string()
  .trim()
  .max(SCOPE_INSTRUCTIONS_MAX_LENGTH);

export const ScopeInstructionsInput = ScopeRef.extend({
  instructions: ScopeInstructions,
});
export type ScopeInstructionsInput = z.infer<typeof ScopeInstructionsInput>;

export const ScopeTrustPolicyInput = ScopeRef.extend({
  trustPolicy: ScopeInstructions,
});
export type ScopeTrustPolicyInput = z.infer<typeof ScopeTrustPolicyInput>;

export const OrganizationDto = z.object({
  instructions: z.string(),
  updatedAt: z.date(),
});
export type OrganizationDto = z.infer<typeof OrganizationDto>;

export const OrganizationInstructionsInput = z.object({
  instructions: ScopeInstructions,
});
export type OrganizationInstructionsInput = z.infer<
  typeof OrganizationInstructionsInput
>;

export const SCOPE_OWNED_OBJECTS_LIMIT = 50;

export const ScopeContentsDto = z.object({
  scopeId: ScopeId,
  agents: z.number(),
  secrets: z.number(),
  skills: z.number(),
  integrations: z.number(),
});
export type ScopeContentsDto = z.infer<typeof ScopeContentsDto>;

export const ScopeContentsListDto = z.object({
  scopes: z.array(ScopeContentsDto),
});
export type ScopeContentsListDto = z.infer<typeof ScopeContentsListDto>;

export const ScopeOwnedObjectDto = z.object({
  integrationId: z.uuid(),
  kind: z.string(),
  objectRef: z.string(),
  agentId: z.uuid(),
  ownedAt: z.date(),
});
export type ScopeOwnedObjectDto = z.infer<typeof ScopeOwnedObjectDto>;

export const ScopeOwnedObjectsDto = z.object({
  objects: z.array(ScopeOwnedObjectDto),
  totals: z.array(z.object({ integrationId: z.uuid(), total: z.number() })),
});
export type ScopeOwnedObjectsDto = z.infer<typeof ScopeOwnedObjectsDto>;

export const PersonActor = z.object({
  kind: z.literal("person"),
  id: z.string(),
  name: z.string(),
});
export type PersonActor = z.infer<typeof PersonActor>;

export const ScopeActor = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("agent"),
    id: z.uuid(),
    name: z.string(),
    address: z.string(),
  }),
  PersonActor,
]);
export type ScopeActor = z.infer<typeof ScopeActor>;

export const ScopeEventAgent = z.object({
  id: z.uuid(),
  name: z.string(),
  address: z.string(),
});
export type ScopeEventAgent = z.infer<typeof ScopeEventAgent>;

export const ScopeEventChange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("created") }),
  z.object({
    kind: z.literal("manages"),
    agent: ScopeEventAgent,
    manages: z.boolean(),
  }),
  z.object({
    kind: z.literal("instructions"),
    previous: z.string(),
    current: z.string(),
  }),
  z.object({
    kind: z.literal("trust_policy"),
    previous: z.string(),
    current: z.string(),
  }),
]);
export type ScopeEventChange = z.infer<typeof ScopeEventChange>;

export const ScopeHistoryQuery = ScopeRef.extend({
  page: z.number().int().min(0).max(1000000).default(0),
});
export type ScopeHistoryQuery = z.infer<typeof ScopeHistoryQuery>;

export const ScopeEventDto = z.object({
  id: z.uuid(),
  actor: ScopeActor,
  change: ScopeEventChange,
  createdAt: z.date(),
});
export type ScopeEventDto = z.infer<typeof ScopeEventDto>;

export const ScopeHistoryDto = z.object({
  events: z.array(ScopeEventDto),
  hasMore: z.boolean(),
});
export type ScopeHistoryDto = z.infer<typeof ScopeHistoryDto>;
