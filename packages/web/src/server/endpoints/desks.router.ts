import { eventIterator } from "@orpc/server";

import {
  DeskEventBatch,
  DeskRef,
  DeskSendDto,
  DeskSendInput,
  DeskStopDto,
} from "@/definitions/desk.defn";
import { SubagentListDto, SubagentRef } from "@/definitions/subagent.defn";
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

const subagentErrors = {
  ...deskErrors,
  SUBAGENT_NOT_FOUND: { status: 404 },
};

export const desksRouter = {
  send: authenticatedProcedure
    .errors({
      ...deskErrors,
      QUOTE_NOT_READABLE: { status: 403 },
      ATTACHMENT_NOT_FOUND: { status: 400 },
    })
    .input(DeskSendInput)
    .output(DeskSendDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.desks.send(input.agentId, {
          content: input.content,
          requestId: input.requestId,
          attachmentIds: input.attachmentIds,
          delivery: input.delivery,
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
  subagents: authenticatedProcedure
    .errors(deskErrors)
    .input(DeskRef)
    .output(SubagentListDto)
    .handler(async ({ context, input, errors }) => ({
      subagents: unwrapOrThrowORPC(
        await context.cradle.desks.subagents(input.agentId),
        errors,
      ),
    })),
  subagentEvents: authenticatedProcedure
    .errors(subagentErrors)
    .input(SubagentRef)
    .output(eventIterator(DeskEventBatch))
    .handler(async function* ({ context, input, errors, signal }) {
      yield* unwrapOrThrowORPC(
        await context.cradle.desks.subagentEvents(
          input.agentId,
          input.conversationId,
          signal,
        ),
        errors,
      );
    }),
  stopSubagent: authenticatedProcedure
    .errors(subagentErrors)
    .input(SubagentRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.desks.stopSubagent(
          input.agentId,
          input.conversationId,
        ),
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
