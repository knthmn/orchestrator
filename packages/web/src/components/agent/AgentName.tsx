import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useMemo } from "react";

import { orpc } from "@/lib/orpc";

type Identity = { name: string; scopeName: string };
type Presentation = {
  stacked?: boolean;
  wrap?: boolean;
  className?: string | undefined;
};

export function AgentName({
  name,
  scopeName,
  stacked = false,
  wrap = false,
  className,
}: Identity & Presentation) {
  const { t } = useLingui();
  const full = t`${name} in ${scopeName}`;
  return (
    <span
      title={full}
      className={cn(
        "max-w-full min-w-0 align-middle",
        stacked
          ? "inline-grid leading-tight"
          : wrap
            ? "whitespace-normal [overflow-wrap:anywhere]"
            : "inline-flex items-baseline",
        className,
      )}
    >
      {stacked ? (
        <>
          <span className={cn("font-semibold", !wrap && "truncate")}>
            {name}
          </span>
          <span className="sr-only">{t` in `}</span>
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
          </span>
          <span
            className={cn(
              "text-muted-foreground",
              !wrap && "shrink-0 whitespace-pre",
            )}
          >
            {" "}
            in{" "}
          </span>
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

export function useAgentLabels() {
  const { t } = useLingui();
  const { data: agents } = useQuery(orpc.agents.list.queryOptions());
  const { data: scopes } = useQuery(orpc.scopes.list.queryOptions());
  return useMemo(() => {
    const groups = new Map(scopes?.scopes.map((s) => [s.id, s.name]));
    const identities = new Map<string, Identity>();
    for (const agent of agents?.agents ?? []) {
      const scopeName = groups.get(agent.scopeId);
      if (scopeName !== undefined)
        identities.set(agent.id, { name: agent.name, scopeName });
    }
    return {
      identity: (id: string) => identities.get(id),
      label: (id: string) => {
        const item = identities.get(id);
        if (!item) return t`Agent unavailable`;
        const { name, scopeName } = item;
        return t`${name} in ${scopeName}`;
      },
    };
  }, [agents, scopes, t]);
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
