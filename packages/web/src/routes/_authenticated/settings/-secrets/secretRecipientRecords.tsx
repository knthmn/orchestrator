import { Trans } from "@lingui/react/macro";

import type { RelatedRecord } from "@/components/page/RelatedRecordsSummary";
import { ScopeLink } from "@/components/scope/ScopeLink";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { scopeTree } from "@/lib/scopeTree";

export function secretRecipientRecords(
  agents: AgentDto[],
  triggers: TriggerDto[],
  scopes: ScopeDto[],
): RelatedRecord[] {
  const order = new Map(
    scopeTree(scopes).map(({ scope }, index) => [scope.id, index]),
  );
  const scopesById = new Map(scopes.map((scope) => [scope.id, scope]));
  const sort = (
    a: { scopeId: string; name: string },
    b: { scopeId: string; name: string },
  ) =>
    (order.get(a.scopeId) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(b.scopeId) ?? Number.MAX_SAFE_INTEGER) ||
    a.name.localeCompare(b.name);
  return [
    ...agents.toSorted(sort).map<RelatedRecord>((agent) => {
      const scope = scopesById.get(agent.scopeId);
      return {
        id: `agent:${agent.id}`,
        label: agent.name,
        link: { to: "/agents/$agentId", params: { agentId: agent.id } },
        group: {
          id: `agents:${agent.scopeId}`,
          label: (
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                <Trans>Agents</Trans>
              </span>
              {scope === undefined ? null : <ScopeLink scope={scope} />}
            </span>
          ),
          searchText: scope?.name ?? "",
        },
      };
    }),
    ...triggers.toSorted(sort).map<RelatedRecord>((trigger) => {
      const scope = scopesById.get(trigger.scopeId);
      return {
        id: `trigger:${trigger.id}`,
        label: trigger.name,
        link: { to: "/triggers/$triggerId", params: { triggerId: trigger.id } },
        group: {
          id: `triggers:${trigger.scopeId}`,
          label: (
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                <Trans>Triggers</Trans>
              </span>
              {scope === undefined ? null : <ScopeLink scope={scope} />}
            </span>
          ),
          searchText: scope?.name ?? "",
        },
      };
    }),
  ];
}
