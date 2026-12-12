import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useState } from "react";

import { EmptyState } from "@/components/page/ListStates";
import { ListSearch } from "@/components/page/ListToolbar";
import { ScopeDot } from "@/components/scope/ScopeDot";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { effectiveDefault, scopeTree } from "@/lib/scopeTree";

import { filterTree } from "./scopeDetails";
import type { ScopesSearchParams } from "./scopesSearch";

export function ScopeTree({
  scopes,
  agents,
  selectedId,
  rootSelected,
  search,
}: {
  scopes: ScopeDto[];
  agents: AgentDto[];
  selectedId: string | undefined;
  rootSelected: boolean;
  search: ScopesSearchParams;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(search.q ?? "");
  const [seen, setSeen] = useState(search.q);
  const [pending, setPending] = useState<(string | undefined)[]>([]);
  if (search.q !== seen) {
    setSeen(search.q);
    const reached = pending.indexOf(search.q);
    if (reached === -1) {
      setPending([]);
      setDraft(search.q ?? "");
    } else {
      setPending(pending.slice(reached + 1));
    }
  }
  const nodes = filterTree(scopeTree(scopes), draft);
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));

  return (
    <nav aria-label={t`Scope tree`} className="space-y-4 [&>search]:w-full">
      <ListSearch
        label={t`Filter scopes`}
        placeholder={t`Filter scopes`}
        value={draft}
        onChange={(value) => {
          const q = value.trim() === "" ? undefined : value;
          setDraft(value);
          setPending((previous) => [...previous, q]);
          void navigate({
            to: ".",
            replace: true,
            search: { ...search, q },
          });
        }}
      />
      {nodes.length === 0 ? (
        <EmptyState title={<Trans>No scope matches the filter.</Trans>} />
      ) : (
        <ul className="space-y-0.5">
          {nodes.map((node) => {
            const scope = node.scope;
            const inherited = effectiveDefault(scopes, scope.id);
            const defaultName =
              inherited === undefined
                ? undefined
                : agentNames.get(inherited.agentId);
            const isInherited = inherited?.from.id !== scope.id;
            const defaultText =
              defaultName === undefined
                ? t`No default agent`
                : isInherited
                  ? t`${defaultName}, inherited`
                  : defaultName;
            const count = agents.filter(
              (agent) =>
                agent.scopeId === scope.id && agent.archivedAt === null,
            ).length;
            const current =
              scope.id === selectedId ||
              (rootSelected && scope.parentId === null);
            return (
              <li key={scope.id}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Link
                        to="/scopes/$scope"
                        params={{ scope: scope.slug }}
                        search={{ ...search, historyPage: undefined }}
                        aria-current={current ? "page" : undefined}
                        className={cn(
                          "grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem] items-start gap-2 rounded-md py-1.5 pe-2 text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
                          current && "bg-muted font-medium",
                        )}
                        style={{
                          paddingInlineStart: `${String(0.5 + Math.min(node.depth, 2) * 0.5)}rem`,
                        }}
                      />
                    }
                  >
                    <span className="min-w-0">
                      <span className="flex min-w-0 items-start gap-1.5">
                        <ScopeDot color={scope.color} className="mt-1.5" />
                        <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
                          {scope.name}
                        </span>
                      </span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">
                        {defaultText}
                      </span>
                    </span>
                    <span className="text-end text-xs font-normal text-muted-foreground tabular-nums">
                      <span aria-hidden>{count}</span>
                      <span className="sr-only">
                        <Plural value={count} one="# agent" other="# agents" />
                      </span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent
                    side="right"
                    align="start"
                    className="block max-w-80 [overflow-wrap:anywhere]"
                  >
                    <p>{scope.name}</p>
                    <p className="mt-1 font-normal">{defaultText}</p>
                  </TooltipContent>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
