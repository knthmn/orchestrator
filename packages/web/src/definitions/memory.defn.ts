import * as z from "zod";

import { ScopeId } from "./scope.defn";

export const MEMORY_CONTENT_MAX_LENGTH = 4_000;
export const MEMORY_SEARCH_MAX_LIMIT = 50;
export const MEMORY_LIST_LIMIT = 50;
export const MEMORY_QUERY_MAX_LENGTH = 500;

export const MemoryCategory = z.enum([
  "preference",
  "convention",
  "lesson",
  "fact",
]);
export type MemoryCategory = z.infer<typeof MemoryCategory>;

export const MemoryEntryId = z.uuid();
export type MemoryEntryId = z.infer<typeof MemoryEntryId>;

const MemoryContent = z.string().trim().min(1).max(MEMORY_CONTENT_MAX_LENGTH);

export const MemoryWriterDto = z.discriminatedUnion("type", [
  z.object({ type: z.literal("agent"), agentId: z.uuid(), name: z.string() }),
  z.object({ type: z.literal("user"), userId: z.string(), name: z.string() }),
]);
export type MemoryWriterDto = z.infer<typeof MemoryWriterDto>;

export const MemoryEntryDto = z.object({
  id: MemoryEntryId,
  scopeId: ScopeId,
  category: MemoryCategory,
  content: z.string(),
  createdBy: MemoryWriterDto.nullable(),
  updatedBy: MemoryWriterDto.nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type MemoryEntryDto = z.infer<typeof MemoryEntryDto>;

export const MemoryEntryListDto = z.object({
  entries: z.array(MemoryEntryDto),
  hasMore: z.boolean(),
});
export type MemoryEntryListDto = z.infer<typeof MemoryEntryListDto>;

export const MemorySort = z.enum(["date", "scope"]);
export type MemorySort = z.infer<typeof MemorySort>;

export const MemoryEntryQuery = z.object({
  sort: MemorySort.optional(),
  offset: z.number().int().min(0).max(1_000_000).optional(),
  query: z.string().trim().max(MEMORY_QUERY_MAX_LENGTH).optional(),
  categories: z
    .array(MemoryCategory)
    .max(MemoryCategory.options.length)
    .optional(),
  scopeIds: z.array(ScopeId).max(500).optional(),
});
export type MemoryEntryQuery = z.infer<typeof MemoryEntryQuery>;

export const MemoryEntryRef = z.object({ entryId: MemoryEntryId });
export type MemoryEntryRef = z.infer<typeof MemoryEntryRef>;

export const MemoryEntryCreateInput = z.object({
  id: MemoryEntryId.optional(),
  scopeId: ScopeId.optional(),
  category: MemoryCategory,
  content: MemoryContent,
});
export type MemoryEntryCreateInput = z.infer<typeof MemoryEntryCreateInput>;

export const MemoryEntryUpdateInput = MemoryEntryRef.extend({
  scopeId: ScopeId.optional(),
  category: MemoryCategory.optional(),
  content: MemoryContent.optional(),
}).refine(
  (input) =>
    input.scopeId !== undefined ||
    input.category !== undefined ||
    input.content !== undefined,
  { message: "Change the scope, the category or the text" },
);
export type MemoryEntryUpdateInput = z.infer<typeof MemoryEntryUpdateInput>;
