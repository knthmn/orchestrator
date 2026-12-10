import { eventIterator } from "@orpc/server";

import {
  AgentSessionDto,
  AgentSessionUpdatesInput,
  AgentSessionSendDto,
  AgentSessionSendInput,
  AgentSessionUpdate,
} from "@/definitions/agentSession.defn";
import {
  authenticatedProcedure,
  sessionErrors,
} from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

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
  updates: authenticatedProcedure
    .errors(sessionErrors)
    .input(AgentSessionUpdatesInput)
    .output(eventIterator(AgentSessionUpdate))
    .handler(async function* ({ context, input, errors, signal }) {
      yield* unwrapOrThrowORPC(
        await context.cradle.agentSessions.updates(input.sessionId, signal),
        errors,
      );
    }),
};
