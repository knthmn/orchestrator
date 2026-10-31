import { eventIterator } from "@orpc/server";

import {
  AgentSessionDto,
  AgentSessionEventBatch,
  AgentSessionEventsInput,
  AgentSessionSendDto,
  AgentSessionSendInput,
} from "@/definitions/agentSession.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const sessionErrors = {
  SESSION_NOT_FOUND: { status: 404 },
  SESSION_LOCKED: { status: 409 },
};

export const agentSessionsRouter = {
  create: authenticatedProcedure
    .output(AgentSessionDto)
    .handler(async ({ context }) => ({
      id: await context.cradle.agentSessions.create(),
    })),
  send: authenticatedProcedure
    .errors(sessionErrors)
    .input(AgentSessionSendInput)
    .output(AgentSessionSendDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.agentSessions.send(input.sessionId, input),
        errors,
      ),
    ),
  events: authenticatedProcedure
    .errors(sessionErrors)
    .input(AgentSessionEventsInput)
    .output(eventIterator(AgentSessionEventBatch))
    .handler(async function* ({ context, input, errors, signal }) {
      yield* unwrapOrThrowORPC(
        await context.cradle.agentSessions.events(input.sessionId, signal),
        errors,
      );
    }),
};
