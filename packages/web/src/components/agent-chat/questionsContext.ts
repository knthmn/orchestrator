import { createContext, useContext } from "react";

import type { QuestionDto } from "@/definitions/question.defn";

export type QuestionsView = {
  agentId: string;
  byId: ReadonlyMap<string, QuestionDto>;
};

export const QuestionsContext = createContext<QuestionsView | undefined>(
  undefined,
);

export function useQuestions(): QuestionsView | undefined {
  return useContext(QuestionsContext);
}
