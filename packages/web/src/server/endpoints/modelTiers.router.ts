import {
  ModelTierListDto,
  ModelTierSetInput,
} from "@/definitions/modelTier.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

export const modelTiersRouter = {
  list: authenticatedProcedure
    .output(ModelTierListDto)
    .handler(({ context }) => context.cradle.modelTiers.list()),
  set: authenticatedProcedure
    .errors({
      MODEL_NOT_FOUND: { status: 404 },
      UNSUPPORTED_THINKING_LEVEL: { status: 400 },
      MEDIUM_REQUIRED: { status: 400 },
    })
    .input(ModelTierSetInput)
    .output(ModelTierListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.modelTiers.set(input), errors),
    ),
};
