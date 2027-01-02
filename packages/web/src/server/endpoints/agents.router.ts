import * as z from "zod";

import {
  AgentAdministratorInput,
  AgentTag,
  AgentTagCountDto,
  AgentCreateInput,
  AgentDto,
  AgentListDto,
  AgentManagesScopeInput,
  AgentMoveInput,
  AgentRef,
  AgentResetMachineInput,
  AgentUpdateInput,
} from "@/definitions/agent.defn";
import {
  authenticatedProcedure,
  personActor,
} from "@/server/endpoints/procedure";
import { RESET_FAILURES } from "@/server/machines/Runner";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { toAgentDto } from "@/server/services/AgentService";

const agentErrors = {
  AGENT_NOT_FOUND: { status: 404 },
  NAME_TAKEN: {
    status: 409,
    data: z.object({ scope: z.string(), name: z.string() }),
  },
  POOL_NOT_FOUND: { status: 404 },
  SCOPE_NOT_FOUND: { status: 404 },
  SCOPE_NOT_MANAGED: { status: 403 },
  AGENT_BUSY: { status: 409 },
  MACHINE_NOT_RESET: {
    status: 503,
    data: z.object({ reason: z.enum(RESET_FAILURES) }),
  },
  AGENT_ARCHIVED: { status: 409 },
  NOT_ADMINISTRATOR: { status: 403 },
};

export const agentsRouter = {
  listTags: authenticatedProcedure
    .output(z.array(AgentTagCountDto))
    .handler(({ context }) => context.cradle.agents.listTags()),
  renameTag: authenticatedProcedure
    .errors({ TAG_MERGE_REQUIRED: { status: 409 } })
    .input(
      z.object({
        from: AgentTag,
        to: AgentTag,
        allowMerge: z.boolean().optional(),
      }),
    )
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.agents.renameTag(
          input.from,
          input.to,
          input.allowMerge,
        ),
        errors,
      );
    }),
  deleteTag: authenticatedProcedure
    .input(z.object({ tag: AgentTag }))
    .output(z.void())
    .handler(({ context, input }) =>
      context.cradle.agents.deleteTag(input.tag),
    ),
  list: authenticatedProcedure
    .output(AgentListDto)
    .handler(async ({ context }) => {
      const { agents, agentSessions, runner } = context.cradle;
      await agents.seed();
      const all = await agents.listAll();
      const activity = new Map(
        (
          await agentSessions.activity(all.map((agent) => agent.deskSessionId))
        ).map((session) => [session.sessionId, session]),
      );
      return {
        agents: all.map(toAgentDto),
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
              working: session.working || session.subagentsWorking,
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
            personActor(context.user),
          ),
          errors,
        ),
      ),
    ),
  setAdministrator: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentAdministratorInput)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.setAdministrator(
            input.agentId,
            input.administrator,
            personActor(context.user),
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
          await context.cradle.agents.move(
            input.agentId,
            input.scopeId,
            personActor(context.user),
          ),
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
  resetMachine: authenticatedProcedure
    .errors(agentErrors)
    .input(AgentResetMachineInput)
    .output(AgentDto)
    .handler(async ({ context, input, errors }) =>
      toAgentDto(
        unwrapOrThrowORPC(
          await context.cradle.agents.resetMachine(input.agentId, {
            deleteWork: input.deleteWork,
          }),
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
