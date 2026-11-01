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

const memoryErrors = { MEMORY_ENTRY_NOT_FOUND: { status: 404 } };

export const memoryRouter = {
  list: authenticatedProcedure
    .input(MemoryEntryQuery)
    .output(MemoryEntryListDto)
    .handler(async ({ context, input }) => {
      const entries = await context.cradle.memory.search({
        query: input.query,
        category: input.category,
        limit: MEMORY_LIST_LIMIT + 1,
      });
      return {
        entries: entries.slice(0, MEMORY_LIST_LIMIT),
        hasMore: entries.length > MEMORY_LIST_LIMIT,
      };
    }),
  create: authenticatedProcedure
    .input(MemoryEntryCreateInput)
    .output(MemoryEntryDto)
    .handler(async ({ context, input }) => {
      const { id, ...values } = input;
      return context.cradle.memory.add(
        values,
        { userId: context.user.id },
        id === undefined ? {} : { id },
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
