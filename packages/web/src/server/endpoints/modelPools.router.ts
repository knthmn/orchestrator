import * as z from "zod";

import {
  ModelPoolListDto,
  ModelPoolRef,
  ModelPoolSaveInput,
  ModelPoolUpdateInput,
} from "@/definitions/modelPool.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const saveErrors = {
  NAME_TAKEN: { status: 409 },
  MODEL_NOT_FOUND: { status: 404 },
  UNSUPPORTED_THINKING_LEVEL: { status: 400 },
  NOT_ADMINISTRATOR: { status: 403 },
} as const;

export const modelPoolsRouter = {
  list: authenticatedProcedure
    .output(ModelPoolListDto)
    .handler(({ context }) => context.cradle.modelPools.list()),
  create: authenticatedProcedure
    .errors(saveErrors)
    .input(ModelPoolSaveInput)
    .output(ModelPoolListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.modelPools.create(input), errors),
    ),
  update: authenticatedProcedure
    .errors({ ...saveErrors, POOL_NOT_FOUND: { status: 404 } })
    .input(ModelPoolUpdateInput)
    .output(ModelPoolListDto)
    .handler(async ({ context, input: { id, ...input }, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelPools.update(id, input),
        errors,
      ),
    ),
  makeDefault: authenticatedProcedure
    .errors({
      POOL_NOT_FOUND: { status: 404 },
      NOT_ADMINISTRATOR: { status: 403 },
    })
    .input(ModelPoolRef)
    .output(ModelPoolListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelPools.makeDefault(input.id),
        errors,
      ),
    ),
  remove: authenticatedProcedure
    .errors({
      POOL_NOT_FOUND: { status: 404 },
      NOT_ADMINISTRATOR: { status: 403 },
      POOL_IS_DEFAULT: { status: 409 },
      POOL_IN_USE: { status: 409, data: z.object({ agents: z.number() }) },
    })
    .input(ModelPoolRef)
    .output(ModelPoolListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelPools.remove(input.id),
        errors,
      ),
    ),
};
