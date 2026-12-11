import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useId, useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  const filterId = useId();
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
    <nav aria-label={t`Scope tree`} className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor={filterId}>
          <Trans>Filter scopes</Trans>
        </Label>
        <Input
          id={filterId}
          type="search"
          value={draft}
          onChange={(event) => {
            const value = event.target.value;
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
      </div>
      {nodes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No scope matches the filter.</Trans>
        </p>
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
            const count = agents.filter(
              (agent) =>
                agent.scopeId === scope.id && agent.archivedAt === null,
            ).length;
            const current =
              scope.id === selectedId ||
              (rootSelected && scope.parentId === null);
            return (
              <li key={scope.id}>
                <Link
                  to="/scopes/$scope"
                  params={{ scope: scope.slug }}
                  search={{ ...search, historyPage: undefined }}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "flex items-start justify-between gap-2 rounded-md py-1.5 pr-2 text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
                    current && "bg-muted font-medium",
                  )}
                  style={{ paddingLeft: `${String(0.5 + node.depth)}rem` }}
                >
                  <span className="min-w-0">
                    <span className="block break-words">{scope.name}</span>
                    <span className="block text-xs font-normal break-words text-muted-foreground">
                      {defaultName === undefined ? (
                        <Trans>No default agent</Trans>
                      ) : isInherited ? (
                        <Trans>{defaultName}, inherited</Trans>
                      ) : (
                        defaultName
                      )}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                    <span aria-hidden>{count}</span>
                    <span className="sr-only">
                      <Plural value={count} one="# agent" other="# agents" />
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
