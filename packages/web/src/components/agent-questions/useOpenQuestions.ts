import { useQuery } from "@tanstack/react-query";

import { orpc } from "@/lib/orpc";

const OPEN_QUESTIONS_REFRESH_MS = 5_000;

export function useOpenQuestions() {
  return useQuery({
    ...orpc.desks.openQuestions.queryOptions(),
    refetchInterval: OPEN_QUESTIONS_REFRESH_MS,
  });
}
