import * as z from "zod";

import { QuestionId, QuotedMessage } from "@/definitions/desk.defn";

export const ASK_PEOPLE_TOOL = "ask_people";
export const WITHDRAW_QUESTION_TOOL = "withdraw_question";
export const QUESTION_MAX_LENGTH = 2_000;
export const QUESTION_OPTION_MAX_LENGTH = 80;
export const QUESTION_OPTIONS_MIN = 2;
export const QUESTION_OPTIONS_MAX = 6;
export const QUESTIONS_SHOWN_MAX = 200;

export function formatQuestionId(id: number): QuestionId {
  return `q${String(id)}`;
}

export function parseQuestionId(id: string): number | undefined {
  return QuestionId.safeParse(id).success ? Number(id.slice(1)) : undefined;
}

export const QuestionState = z.enum(["open", "answered", "withdrawn"]);
export type QuestionState = z.infer<typeof QuestionState>;

export const QuestionDto = z.object({
  id: QuestionId,
  agentId: z.string(),
  question: z.string(),
  options: z.array(z.string()),
  freeText: z.boolean(),
  quotes: z.array(QuotedMessage),
  askedAt: z.date(),
  state: QuestionState,
  answeredBy: z.string().nullable(),
  answer: z.string().nullable(),
  closedAt: z.date().nullable(),
});
export type QuestionDto = z.infer<typeof QuestionDto>;

export const QuestionListDto = z.object({ questions: z.array(QuestionDto) });
export type QuestionListDto = z.infer<typeof QuestionListDto>;

export const OpenQuestionDto = QuestionDto.extend({
  agentName: z.string(),
  agentSlug: z.string(),
  scopeId: z.string(),
});
export type OpenQuestionDto = z.infer<typeof OpenQuestionDto>;

export const OpenQuestionListDto = z.object({
  questions: z.array(OpenQuestionDto),
  total: z.number().int(),
});
export type OpenQuestionListDto = z.infer<typeof OpenQuestionListDto>;
