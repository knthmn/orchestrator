import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { EmptyState } from "@/components/page/ListStates";
import { ListSearch } from "@/components/page/ListToolbar";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import { filterScopes, managersOf } from "./scopeDetails";
import type { ScopesSearchParams } from "./scopesSearch";

export function ScopeList({
  scopes,
  agents,
  selectedId,
  organizationSelected,
  search,
  onNew,
}: {
  scopes: ScopeDto[];
  agents: AgentDto[];
  selectedId: string | undefined;
  organizationSelected: boolean;
  search: ScopesSearchParams;
  onNew: () => void;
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
  const visible = filterScopes(scopes, draft);
  const total = scopes.length;

  return (
    <nav aria-label={t`Scopes`} className="space-y-4 [&>search]:w-full">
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
      <div className="space-y-2">
        <Link
          to="/scopes"
          search={{ ...search, historyPage: undefined, org: true }}
          aria-current={organizationSelected ? "page" : undefined}
          className={cn(
            "block rounded-md px-2 py-1.5 text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
            organizationSelected && "bg-muted font-medium",
          )}
        >
          <span className="block">
            <Trans>Organization</Trans>
          </span>
          <span className="block text-xs font-normal text-muted-foreground">
            <Trans>Instructions for every agent</Trans>
          </span>
        </Link>
        <div className="flex items-center justify-between border-t ps-2 pt-2 text-xs font-medium text-muted-foreground">
          <h2>
            <Trans>Scopes {total}</Trans>
          </h2>
          <Button variant="ghost" size="xs" onClick={onNew}>
            <PlusIcon aria-hidden />
            <Trans>New</Trans>
          </Button>
        </div>
      </div>
      {visible.length === 0 ? (
        <EmptyState title={<Trans>No scope matches the filter.</Trans>} />
      ) : (
        <ul className="space-y-0.5">
          {visible.map((scope) => {
            const managers = managersOf(scope.id, agents).map(
              (agent) => agent.name,
            );
            const managerText =
              managers.length === 0 ? t`No manager` : managers.join(", ");
            const count = agents.filter(
              (agent) =>
                agent.scopeId === scope.id && agent.archivedAt === null,
            ).length;
            const current = scope.id === selectedId;
            return (
              <li key={scope.id}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Link
                        to="/scopes/$scope"
                        params={{ scope: scope.slug }}
                        search={{
                          ...search,
                          historyPage: undefined,
                          org: undefined,
                        }}
                        aria-current={current ? "page" : undefined}
                        className={cn(
                          "grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem] items-start gap-2 rounded-md py-1.5 ps-2 pe-2 text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
                          current && "bg-muted font-medium",
                        )}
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
                        {managerText}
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
                    <p className="mt-1 font-normal">{managerText}</p>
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
