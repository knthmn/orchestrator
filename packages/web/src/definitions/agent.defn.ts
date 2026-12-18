import * as z from "zod";

import { ModelPoolId } from "@/definitions/modelPool.defn";
import { PersonActor, ScopeId } from "@/definitions/scope.defn";

export const AGENT_NAME_MAX_LENGTH = 60;
export const AGENT_ROLE_MAX_LENGTH = 100;
export const AGENT_INSTRUCTIONS_MAX_LENGTH = 20_000;

export const AGENT_TAG_MAX_LENGTH = 40;
export const AGENT_TAG_LIMIT = 10;
export const AgentTag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(AGENT_TAG_MAX_LENGTH)
  .regex(/^[a-z0-9_:/-]+$/);
export const AgentTags = z
  .array(AgentTag)
  .max(AGENT_TAG_LIMIT)
  .transform((tags) => [...new Set(tags)]);
export const AgentTagCountDto = z.object({
  tag: AgentTag,
  count: z.number().int().nonnegative(),
});
export type AgentTagCountDto = z.infer<typeof AgentTagCountDto>;

export const ViewLevel = z.enum(["people", "team", "all"]);
export type ViewLevel = z.infer<typeof ViewLevel>;

export const AgentId = z.uuid();
export type AgentId = z.infer<typeof AgentId>;

export function normalizeAgentRef(ref: string): string {
  return ref.trim().replace(/^#/, "").toLowerCase();
}

export function matchesAgentRef(
  agent: { id: string; address: string },
  ref: string,
): boolean {
  const normalized = normalizeAgentRef(ref);
  return agent.address === normalized || agent.id === normalized;
}

const oneLine = /^[^\r\n]*$/;

export const AGENT_KINDS = {
  lead: "Sets direction across teams or projects",
  coordinate: "Plans and routes work between agents",
  plan: "Breaks work into tasks and specs",
  build: "Implements features and changes",
  fix: "Repairs and maintains existing work",
  review: "Checks the work of others",
  test: "Verifies that things behave as intended",
  integrate: "Merges, releases and deploys",
  operate: "Runs and administers infrastructure",
  monitor: "Watches systems or sources and alerts",
  secure: "Handles security and access",
  research: "Finds and reads sources",
  analyze: "Works with data and metrics",
  advise: "Gives expert opinions",
  design: "Designs UI, UX and visuals",
  write: "Writes docs, posts and copy",
  translate: "Translates languages and formats",
  support: "Answers requests from people",
  assist: "Does personal tasks and errands",
  schedule: "Keeps time, reminders and routines",
  communicate: "Announces and reports",
  data: "Stores and moves data",
  finance: "Handles money and accounts",
  teach: "Explains and tutors",
  curate: "Collects and organizes material",
  general: "Fits no other meaning",
} as const;

export const AgentKind = z.enum(
  Object.keys(AGENT_KINDS) as [
    keyof typeof AGENT_KINDS,
    ...(keyof typeof AGENT_KINDS)[],
  ],
);
export type AgentKind = z.infer<typeof AgentKind>;

const AgentName = z
  .string()
  .trim()
  .min(1)
  .max(AGENT_NAME_MAX_LENGTH)
  .regex(oneLine);
const AgentRole = z.string().trim().max(AGENT_ROLE_MAX_LENGTH).regex(oneLine);
const AgentInstructions = z.string().max(AGENT_INSTRUCTIONS_MAX_LENGTH);

export const AgentDto = z.object({
  id: AgentId,
  address: z.string(),
  name: z.string(),
  role: z.string(),
  kind: AgentKind,
  tags: z.array(z.string()),
  createdByAgentId: AgentId.nullable(),
  instructions: z.string(),
  poolId: ModelPoolId,
  viewLevel: ViewLevel,
  scopeId: ScopeId,
  managesScope: z.boolean(),
  administrator: z.boolean(),
  administratorGrantedAt: z.date().nullable(),
  administratorGrantedBy: PersonActor.nullable(),
  archivedAt: z.date().nullable(),
  createdAt: z.date(),
});
export type AgentDto = z.infer<typeof AgentDto>;

export const AgentMachineDto = z.object({
  agentId: AgentId,
  state: z.enum(["off", "starting", "on"]),
  memoryUsedBytes: z.number().optional(),
  memoryTotalBytes: z.number().optional(),
  cpuPercent: z.number().optional(),
});
export type AgentMachineDto = z.infer<typeof AgentMachineDto>;

export const AgentActivityDto = z.object({
  agentId: AgentId,
  working: z.boolean(),
  failed: z.boolean(),
  lastRunStartedAt: z.date().optional(),
  lastRunEndedAt: z.date().optional(),
});
export type AgentActivityDto = z.infer<typeof AgentActivityDto>;

export const AgentListDto = z.object({
  agents: z.array(AgentDto),
  machines: z.array(AgentMachineDto),
  activity: z.array(AgentActivityDto),
});
export type AgentListDto = z.infer<typeof AgentListDto>;

export const AgentRef = z.object({ agentId: AgentId });
export type AgentRef = z.infer<typeof AgentRef>;

export const AgentResetMachineInput = AgentRef.extend({
  deleteWork: z.boolean(),
});
export type AgentResetMachineInput = z.infer<typeof AgentResetMachineInput>;

export const AgentCreateInput = z.object({
  name: AgentName,
  role: AgentRole,
  kind: AgentKind.optional(),
  tags: AgentTags.optional(),
  instructions: AgentInstructions,
  poolId: ModelPoolId.optional(),
  viewLevel: ViewLevel.optional(),
  scopeId: ScopeId.optional(),
});
export type AgentCreateInput = z.infer<typeof AgentCreateInput>;

export const AgentUpdateInput = AgentRef.extend({
  name: AgentName.optional(),
  role: AgentRole.optional(),
  kind: AgentKind.optional(),
  tags: AgentTags.optional(),
  instructions: AgentInstructions.optional(),
  poolId: ModelPoolId.optional(),
  viewLevel: ViewLevel.optional(),
});
export type AgentUpdateInput = z.infer<typeof AgentUpdateInput>;

export const AgentMoveInput = AgentRef.extend({ scopeId: ScopeId });
export type AgentMoveInput = z.infer<typeof AgentMoveInput>;

export const AgentChanges = AgentUpdateInput.omit({ agentId: true });
export type AgentChanges = z.infer<typeof AgentChanges>;

export const AgentManagesScopeInput = AgentRef.extend({
  managesScope: z.boolean(),
});
export type AgentManagesScopeInput = z.infer<typeof AgentManagesScopeInput>;

export const AgentAdministratorInput = AgentRef.extend({
  administrator: z.boolean(),
});
export type AgentAdministratorInput = z.infer<typeof AgentAdministratorInput>;

export const AgentSortKey = z.enum([
  "agent",
  "scope",
  "pool",
  "state",
  "tags",
  "createdBy",
  "lastRun",
  "memory",
  "cpu",
]);
export type AgentSortKey = z.infer<typeof AgentSortKey>;

export const SortDirection = z.enum(["asc", "desc"]);
export type SortDirection = z.infer<typeof SortDirection>;

export const AgentShow = z.enum(["active", "archived", "all"]);
export type AgentShow = z.infer<typeof AgentShow>;
