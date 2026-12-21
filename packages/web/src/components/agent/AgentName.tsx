import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useMemo } from "react";

import type { AgentListDto } from "@/definitions/agent.defn";
import type { ScopeListDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

type Identity = { name: string; scopeName: string };
type Presentation = {
  stacked?: boolean;
  wrap?: boolean;
  className?: string | undefined;
};

export function agentNameMessage(name: string, scopeName: string) {
  return msg`${name} @ ${scopeName}`;
}

export function AgentName({
  name,
  scopeName,
  stacked = false,
  wrap = false,
  className,
}: Identity & Presentation) {
  const { _ } = useLingui();
  const full = _(agentNameMessage(name, scopeName));
  return (
    <span
      title={full}
      className={cn(
        "max-w-full min-w-0 align-middle",
        stacked
          ? "inline-grid leading-tight"
          : wrap
            ? "whitespace-normal [overflow-wrap:anywhere]"
            : "inline-flex items-baseline gap-1",
        className,
      )}
    >
      {stacked ? (
        <>
          <span className={cn("font-semibold", !wrap && "truncate")}>
            {name}
          </span>{" "}
          <span className="sr-only">@</span>{" "}
          <span
            className={cn("text-xs text-muted-foreground", !wrap && "truncate")}
          >
            {scopeName}
          </span>
        </>
      ) : (
        <Trans>
          <span className={cn("font-semibold", !wrap && "truncate")}>
            {name}
          </span>{" "}
          <span className="shrink-0 text-muted-foreground">@</span>{" "}
          <span
            className={cn(
              "text-muted-foreground",
              !wrap && "min-w-[min(40%,5ch)] truncate",
            )}
          >
            {scopeName}
          </span>
        </Trans>
      )}
    </span>
  );
}

const indexes = new WeakMap<
  AgentListDto,
  { scopes: ScopeListDto; identities: ReadonlyMap<string, Identity> }
>();
function indexAgents(
  agents: AgentListDto | undefined,
  scopes: ScopeListDto | undefined,
) {
  if (!agents || !scopes) return new Map<string, Identity>();
  const cached = indexes.get(agents);
  if (cached?.scopes === scopes) return cached.identities;
  const groups = new Map(scopes.scopes.map((s) => [s.id, s.name]));
  const identities = new Map<string, Identity>();
  for (const agent of agents.agents) {
    const scopeName = groups.get(agent.scopeId);
    if (scopeName !== undefined)
      identities.set(agent.id, { name: agent.name, scopeName });
  }
  indexes.set(agents, { scopes, identities });
  return identities;
}

export function useAgentLabels() {
  const { _ } = useLingui();
  const { data: agents } = useQuery(orpc.agents.list.queryOptions());
  const { data: scopes } = useQuery(orpc.scopes.list.queryOptions());
  return useMemo(() => {
    const identities = indexAgents(agents, scopes);
    return {
      identity: (id: string) => identities.get(id),
      label: (id: string) => {
        const item = identities.get(id);
        if (!item) return _(msg`Agent unavailable`);
        const { name, scopeName } = item;
        return _(agentNameMessage(name, scopeName));
      },
    };
  }, [agents, scopes, _]);
}

export function AgentNameById({
  agentId,
  ...props
}: Presentation & { agentId: string }) {
  const { identity } = useAgentLabels();
  const item = identity(agentId);
  return item ? (
    <AgentName {...item} {...props} />
  ) : (
    <Trans>Agent unavailable</Trans>
  );
}
