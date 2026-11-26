import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";

import type { AgentDto, AgentUnreadDto } from "@/definitions/agent.defn";
import type { QuestionDto } from "@/definitions/question.defn";
import { useTierLabels } from "@/hooks/useTierLabels";

type AgentQuestions = { count: number; newest: QuestionDto };

export function AgentList({
  agents,
  scopeNames,
  unread = new Map(),
  questions = new Map(),
}: {
  agents: AgentDto[];
  scopeNames: Map<string, string>;
  unread?: ReadonlyMap<string, AgentUnreadDto>;
  questions?: ReadonlyMap<string, AgentQuestions>;
}) {
  const { t, i18n } = useLingui();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
  const { tierName } = useTierLabels();
  return (
    <ul className="divide-y rounded-md border">
      {agents.map((agent) => {
        const tier = tierName(agent.tier);
        const message = unread.get(agent.id);
        const asked = questions.get(agent.id);
        const askedCount = asked?.count ?? 0;
        return (
          <li key={agent.id}>
            <Link
              to="/agents/$agentId"
              params={{ agentId: agent.id }}
              className="flex items-start gap-3 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
            >
              <span
                aria-hidden
                className={cn(
                  "mt-2 size-2 shrink-0 rounded-full",
                  asked !== undefined
                    ? "bg-amber-500"
                    : message !== undefined && "bg-sky-500",
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium break-words">{agent.name}</span>
                {asked === undefined ? null : (
                  <span className="ms-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
                    <Plural
                      value={askedCount}
                      one="# open question"
                      other="# open questions"
                    />
                  </span>
                )}
                {message === undefined ? null : (
                  <span className="ms-2 inline-block rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-900 dark:bg-sky-900/40 dark:text-sky-100">
                    <Trans>New message</Trans>
                  </span>
                )}
                <span className="block text-sm text-muted-foreground">
                  {[
                    agent.role,
                    `@${agent.slug}`,
                    scopeNames.get(agent.scopeId) ?? "",
                    t`${tier} tier`,
                  ]
                    .filter((part) => part !== "")
                    .join(" · ")}
                </span>
                {asked === undefined ? null : (
                  <span className="mt-1 line-clamp-2 text-sm [overflow-wrap:anywhere]">
                    {plainPreview(asked.newest.question)}
                  </span>
                )}
                {message === undefined || asked !== undefined ? null : (
                  <span className="mt-1 line-clamp-2 text-sm [overflow-wrap:anywhere]">
                    {plainPreview(message.text)}
                  </span>
                )}
              </span>
              {asked !== undefined ? (
                <time
                  dateTime={asked.newest.askedAt.toISOString()}
                  className="shrink-0 text-xs text-muted-foreground"
                >
                  {time.format(asked.newest.askedAt)}
                </time>
              ) : message === undefined ? null : (
                <time
                  dateTime={message.at.toISOString()}
                  className="shrink-0 text-xs text-muted-foreground"
                >
                  {time.format(message.at)}
                </time>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function plainPreview(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|>)\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function questionsByAgent(
  questions: readonly QuestionDto[],
): Map<string, AgentQuestions> {
  const byAgent = new Map<string, AgentQuestions>();
  for (const question of questions) {
    const current = byAgent.get(question.agentId);
    byAgent.set(question.agentId, {
      count: (current?.count ?? 0) + 1,
      newest:
        current === undefined || current.newest.askedAt < question.askedAt
          ? question
          : current.newest,
    });
  }
  return byAgent;
}

export function questionsFirst(
  agents: readonly AgentDto[],
  questions: ReadonlyMap<string, AgentQuestions>,
): AgentDto[] {
  return [...agents].sort(
    (a, b) =>
      (questions.get(b.id)?.newest.askedAt.getTime() ?? -Infinity) -
      (questions.get(a.id)?.newest.askedAt.getTime() ?? -Infinity),
  );
}
