import { eventIterator } from "@orpc/server";

import { ConversationHistory } from "@/definitions/agentSession.defn";
import { AttentionDto, AttentionListDto } from "@/definitions/attention.defn";
import {
  DeskHistoryInput,
  DeskRef,
  DeskSendDto,
  DeskSendInput,
  DeskStopDto,
  DeskUpdate,
} from "@/definitions/desk.defn";
import {
  SubagentHistoryInput,
  SubagentListDto,
  SubagentRef,
  SubagentUsageDto,
} from "@/definitions/subagent.defn";
import { senderLabel } from "@/lib/senderLabel";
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

const sendErrors = {
  QUOTE_NOT_READABLE: { status: 403 },
  ATTACHMENT_NOT_FOUND: { status: 400 },
  FILE_REFUSED: { status: 400 },
  NOT_DELIVERED: { status: 503 },
};

const subagentErrors = {
  ...deskErrors,
  SUBAGENT_NOT_FOUND: { status: 404 },
};

export const desksRouter = {
  send: authenticatedProcedure
    .errors({ ...deskErrors, ...sendErrors })
    .input(DeskSendInput)
    .output(DeskSendDto)
    .handler(async ({ context, input, errors }) => {
      const person = {
        userId: context.user.id,
        name: senderLabel(context.user),
      };
      return unwrapOrThrowORPC(
        await context.cradle.desks.send(input.agentId, {
          content: input.content,
          requestId: input.requestId,
          attachmentIds: input.attachmentIds,
          delivery: input.delivery,
          from: { type: "user", ...person },
        }),
        errors,
      );
    }),
  attention: authenticatedProcedure
    .output(AttentionListDto)
    .handler(async ({ context }) => ({
      entries: await context.cradle.attention.list(),
    })),
  agentAttention: authenticatedProcedure
    .errors(deskErrors)
    .input(DeskRef)
    .output(AttentionDto.nullable())
    .handler(async ({ context, input, errors }) => {
      const agent = await context.cradle.agents.get(input.agentId);
      if (agent.isErr()) throw errors.AGENT_NOT_FOUND();
      return (await context.cradle.attention.get(input.agentId)) ?? null;
    }),
  updates: authenticatedProcedure
    .errors(deskErrors)
    .input(DeskRef)
    .output(eventIterator(DeskUpdate))
    .handler(async function* ({ context, input, errors, signal }) {
      yield* unwrapOrThrowORPC(
        await context.cradle.desks.updates(input.agentId, signal),
        errors,
      );
    }),
  history: authenticatedProcedure
    .errors(deskErrors)
    .input(DeskHistoryInput)
    .output(ConversationHistory)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.desks.history(input.agentId, input.before),
        errors,
      ),
    ),
  subagentUsage: authenticatedProcedure
    .errors({ AGENT_NOT_FOUND: { status: 404 } })
    .input(DeskRef)
    .output(SubagentUsageDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.subagentUsage.read(input.agentId),
        errors,
      ),
    ),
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
  subagentUpdates: authenticatedProcedure
    .errors(subagentErrors)
    .input(SubagentRef)
    .output(eventIterator(DeskUpdate))
    .handler(async function* ({ context, input, errors, signal }) {
      yield* unwrapOrThrowORPC(
        await context.cradle.desks.subagentUpdates(
          input.agentId,
          input.conversationId,
          signal,
        ),
        errors,
      );
    }),
  subagentHistory: authenticatedProcedure
    .errors(subagentErrors)
    .input(SubagentHistoryInput)
    .output(ConversationHistory)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.desks.subagentHistory(
          input.agentId,
          input.conversationId,
          input.before,
        ),
        errors,
      ),
    ),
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
    .handler(async ({ context, input, errors }) => {
      const withdrawn = unwrapOrThrowORPC(
        await context.cradle.desks.stop(input.agentId),
        errors,
      );
      return { withdrawn };
    }),
};
