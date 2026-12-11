import {
  MEMORY_LIST_LIMIT,
  MemoryEntryCreateInput,
  MemoryEntryDto,
  MemoryEntryListDto,
  MemoryEntryQuery,
  MemoryEntryRef,
  MemoryEntryUpdateInput,
} from "@/definitions/memory.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const memoryErrors = {
  MEMORY_ENTRY_NOT_FOUND: { status: 404 },
  SCOPE_NOT_FOUND: { status: 404 },
};

export const memoryRouter = {
  list: authenticatedProcedure
    .input(MemoryEntryQuery)
    .output(MemoryEntryListDto)
    .handler(async ({ context, input }) => {
      let scopeIds: string[] | undefined;
      if (input.scopeId !== undefined) {
        const scopes = await context.cradle.scopes.list();
        const children = new Map<string, string[]>();
        for (const scope of scopes) {
          if (scope.parentId === null) continue;
          const siblings = children.get(scope.parentId) ?? [];
          siblings.push(scope.id);
          children.set(scope.parentId, siblings);
        }
        const ids = new Set<string>();
        if (scopes.some((scope) => scope.id === input.scopeId)) {
          ids.add(input.scopeId);
          for (const id of ids) {
            for (const child of children.get(id) ?? []) ids.add(child);
          }
        }
        scopeIds = [...ids];
      }
      const entries = await context.cradle.memory.search({
        query: input.query,
        category: input.category,
        scopeIds,
        sort: input.sort ?? "date",
        offset: input.offset,
        limit: MEMORY_LIST_LIMIT + 1,
      });
      return {
        entries: entries.slice(0, MEMORY_LIST_LIMIT),
        hasMore: entries.length > MEMORY_LIST_LIMIT,
      };
    }),
  create: authenticatedProcedure
    .errors(memoryErrors)
    .input(MemoryEntryCreateInput)
    .output(MemoryEntryDto)
    .handler(async ({ context, input, errors }) => {
      const { id, scopeId, ...values } = input;
      return unwrapOrThrowORPC(
        await context.cradle.memory.add(
          {
            ...values,
            scopeId: scopeId ?? (await context.cradle.scopes.root()).id,
          },
          { userId: context.user.id },
          id === undefined ? {} : { id },
        ),
        errors,
      );
    }),
  update: authenticatedProcedure
    .errors(memoryErrors)
    .input(MemoryEntryUpdateInput)
    .output(MemoryEntryDto)
    .handler(async ({ context, input, errors }) => {
      const { entryId, ...changes } = input;
      return unwrapOrThrowORPC(
        await context.cradle.memory.update(entryId, changes, {
          userId: context.user.id,
        }),
        errors,
      );
    }),
  remove: authenticatedProcedure
    .errors(memoryErrors)
    .input(MemoryEntryRef)
    .output(MemoryEntryRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.memory.remove(input.entryId),
        errors,
      );
      return { entryId: input.entryId };
    }),
};
