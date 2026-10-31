import { eventIterator } from "@orpc/server";

import {
  DeskEventBatch,
  DeskRef,
  DeskSendDto,
  DeskSendInput,
  DeskStopDto,
} from "@/definitions/desk.defn";
import {
  authenticatedProcedure,
  sessionErrors,
} from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

export const desksRouter = {
  send: authenticatedProcedure
    .errors(sessionErrors)
    .input(DeskSendInput)
    .output(DeskSendDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.desks.send(input.agent, {
          content: input.content,
          requestId: input.requestId,
          from: {
            type: "user",
            userId: context.user.id,
            name: context.user.name || context.user.email,
          },
        }),
        errors,
      ),
    ),
  events: authenticatedProcedure
    .errors(sessionErrors)
    .input(DeskRef)
    .output(eventIterator(DeskEventBatch))
    .handler(async function* ({ context, input, errors, signal }) {
      yield* unwrapOrThrowORPC(
        await context.cradle.desks.events(input.agent, signal),
        errors,
      );
    }),
  stop: authenticatedProcedure
    .errors(sessionErrors)
    .input(DeskRef)
    .output(DeskStopDto)
    .handler(async ({ context, input, errors }) => ({
      withdrawn: unwrapOrThrowORPC(
        await context.cradle.desks.stop(input.agent),
        errors,
      ),
    })),
};
