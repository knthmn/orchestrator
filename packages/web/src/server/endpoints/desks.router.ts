import { eventIterator } from "@orpc/server";
import * as z from "zod";

import {
  DeskEventBatch,
  DeskRef,
  DeskSendDto,
  DeskSendInput,
  DeskStopDto,
} from "@/definitions/desk.defn";
import {
  OpenQuestionListDto,
  parseQuestionId,
  QuestionListDto,
} from "@/definitions/question.defn";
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

const answerErrors = {
  QUOTE_NOT_READABLE: { status: 403 },
  ATTACHMENT_NOT_FOUND: { status: 400 },
  QUESTION_NOT_FOUND: { status: 404 },
  ANSWER_NOT_AN_OPTION: { status: 400 },
  STILL_SENDING: { status: 409 },
  QUESTION_CLOSED: {
    status: 409,
    data: z.object({
      state: z.enum(["answered", "withdrawn"]),
      answeredBy: z.string().nullable(),
    }),
  },
};

const subagentErrors = {
  ...deskErrors,
  SUBAGENT_NOT_FOUND: { status: 404 },
};

export const desksRouter = {
  send: authenticatedProcedure
    .errors({ ...deskErrors, ...answerErrors })
    .input(DeskSendInput)
    .output(DeskSendDto)
    .handler(async ({ context, input, errors }) => {
      const person = {
        userId: context.user.id,
        name: context.user.name || context.user.email,
      };
      const questionId =
        input.answers === undefined
          ? undefined
          : parseQuestionId(input.answers);
      if (questionId !== undefined) {
        return unwrapOrThrowORPC(
          await context.cradle.questions.answer(
            input.agentId,
            questionId,
            person,
            {
              text: input.content,
              requestId: input.requestId,
              attachmentIds: input.attachmentIds,
              delivery: input.delivery,
            },
          ),
          errors,
        );
      }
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
  openQuestions: authenticatedProcedure
    .output(OpenQuestionListDto)
    .handler(async ({ context }) => context.cradle.questions.openQuestions()),
  questions: authenticatedProcedure
    .errors(deskErrors)
    .input(DeskRef)
    .output(QuestionListDto)
    .handler(async ({ context, input, errors }) => {
      const agent = await context.cradle.agents.get(input.agentId);
      if (agent.isErr()) throw errors.AGENT_NOT_FOUND();
      return {
        questions: await context.cradle.questions.list(input.agentId),
      };
    }),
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
    .handler(async ({ context, input, errors }) => {
      const withdrawn = unwrapOrThrowORPC(
        await context.cradle.desks.stop(input.agentId),
        errors,
      );
      await context.cradle.questions.reopenWithdrawn(input.agentId, withdrawn);
      return { withdrawn };
    }),
};
