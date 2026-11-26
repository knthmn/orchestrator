import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";

import type { AgentDto, AgentUnreadDto } from "@/definitions/agent.defn";
import { useTierLabels } from "@/hooks/useTierLabels";

export function AgentList({
  agents,
  scopeNames,
  unread = new Map(),
}: {
  agents: AgentDto[];
  scopeNames: Map<string, string>;
  unread?: ReadonlyMap<string, AgentUnreadDto>;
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
                  message !== undefined && "bg-sky-500",
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium break-words">{agent.name}</span>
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
                {message === undefined ? null : (
                  <span className="mt-1 line-clamp-2 text-sm [overflow-wrap:anywhere]">
                    {plainPreview(message.text)}
                  </span>
                )}
              </span>
              {message === undefined ? null : (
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
    .replace(/[*_`~#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
