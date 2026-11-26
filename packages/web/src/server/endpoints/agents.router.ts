import * as z from "zod";

import {
  AgentCreateInput,
  AgentDto,
  AgentListDto,
  AgentManagesScopeInput,
  AgentMoveInput,
  AgentRef,
  AgentUpdateInput,
} from "@/definitions/agent.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { toAgentDto } from "@/server/services/AgentService";

const agentErrors = {
  AGENT_NOT_FOUND: { status: 404 },
  NAME_TAKEN: { status: 409 },
  AGENT_ARCHIVED: { status: 409 },
  SCOPE_NOT_FOUND: { status: 404 },
  AGENT_IS_DEFAULT: { status: 409, data: z.object({ scope: z.string() }) },
  NO_DEFAULT_AGENT: { status: 404 },
  HAS_AGENT_INTEGRATION: { status: 409, data: z.object({ kind: z.string() }) },
};

export const agentsRouter = {
  list: authenticatedProcedure
    .output(AgentListDto)
    .handler(async ({ context }) => {
      const { agents, agentSessions, peopleMessages, runner } = context.cradle;
      await agents.seed();
      const [all, latest, read] = await Promise.all([
        agents.listAll(),
        peopleMessages.latest(),
        peopleMessages.readTimes(context.user.id),
      ]);
      const activity = new Map(
        (
          await agentSessions.activity(all.map((agent) => agent.deskSessionId))
        ).map((session) => [session.sessionId, session]),
      );
      return {
        agents: all.map(toAgentDto),
        unread: latest
          .filter((message) => {
            const readAt = read.get(message.agentId);
            return readAt === undefined || readAt < message.at;
          })
          .map((message) => ({
            agentId: message.agentId,
            text: message.text,
            at: message.at,
          })),
        machines: all.map((agent) => ({
          agentId: agent.id,
          ...runner.status(agent.id),
        })),
        activity: all.flatMap((agent) => {
          const session = activity.get(agent.deskSessionId);
          if (session === undefined) return [];
          return [
            {
              agentId: agent.id,
              working: session.working,
              failed: session.failed,
              ...(session.lastRunStartedAt === undefined
                ? {}
                : { lastRunStartedAt: session.lastRunStartedAt }),
              ...(session.lastRunEndedAt === undefined
                ? {}
                : { lastRunEndedAt: session.lastRunEndedAt }),
            },
          ];
        }),
      };
    }),
  markRead: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.agents.get(input.agentId), errors);
      await context.cradle.peopleMessages.markRead(
        context.user.id,
        input.agentId,
      );
    }),
  get: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentRef)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.get(input.agentId),
          errors,
        ),
      ),
    ),
  rootDefault: authenticatedProcedure
    .errors(agentErrors)
    .output(AgentDto)
    .handler(async ({ context, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(await context.cradle.agents.rootDefault(), errors),
      ),
    ),
  setManagesScope: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentManagesScopeInput)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.setManagesScope(
            input.agentId,
            input.managesScope,
          ),
          errors,
        ),
      ),
    ),
  create: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentCreateInput)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(await context.cradle.agents.create(input), errors),
      ),
    ),
  update: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentUpdateInput)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) => {
      const { agentId, ...changes } = input;
      return toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.update(agentId, changes),
          errors,
        ),
      );
    }),
  move: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentMoveInput)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.move(input.agentId, input.scopeId),
          errors,
        ),
      ),
    ),
  archive: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentRef)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.archive(input.agentId),
          errors,
        ),
      ),
    ),
  revive: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentRef)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.revive(input.agentId),
          errors,
        ),
      ),
    ),
};
