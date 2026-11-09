import {
  AgentCreateInput,
  AgentDto,
  AgentListDto,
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
  LEAD_IS_PERMANENT: { status: 409 },
  AGENT_ARCHIVED: { status: 409 },
  SCOPE_NOT_FOUND: { status: 404 },
  LEAD_STAYS_IN_ROOT: { status: 409 },
};

export const agentsRouter = {
  list: authenticatedProcedure
    .output(AgentListDto)
    .handler(async ({ context }) => {
      const { agents } = context.cradle;
      await agents.lead();
      return { agents: (await agents.listAll()).map(toAgentDto) };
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
  lead: authenticatedProcedure
    .output(AgentDto)
    .handler(async ({ context }) =>
      toAgentDto(await context.cradle.agents.lead()),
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
