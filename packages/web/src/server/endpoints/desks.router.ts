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

const deskErrors = {
  ...sessionErrors,
  AGENT_NOT_FOUND: { status: 404 },
  AGENT_ARCHIVED: { status: 409 },
};

export const desksRouter = {
  send: authenticatedProcedure
    .errors(deskErrors)
    .input(DeskSendInput)
    .output(DeskSendDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.desks.send(input.agentId, {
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
    .errors(deskErrors)
    .input(DeskRef)
    .output(eventIterator(DeskEventBatch))
    .handler(async function* ({ context, input, errors, signal }) {
      yield* unwrapOrThrowORPC(
        await context.cradle.desks.events(input.agentId, signal),
        errors,
      );
    }),
  stop: authenticatedProcedure
    .errors(deskErrors)
    .input(DeskRef)
    .output(DeskStopDto)
    .handler(async ({ context, input, errors }) => ({
      withdrawn: unwrapOrThrowORPC(
        await context.cradle.desks.stop(input.agentId),
        errors,
      ),
    })),
};
