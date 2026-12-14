import { Trans, useLingui } from "@lingui/react/macro";

import type { RelatedRecord } from "@/components/page/RelatedRecordsSummary";
import { ScopeLink } from "@/components/scope/ScopeLink";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";

import type { draftSecretReach } from "./draftSecretReach";
import { EligibilityRows } from "./EligibilityRows";

export function NewSecretScopes({
  reach,
  scopes,
  agents,
  triggers,
  selected,
  displaced,
  includeChildScopes,
}: {
  reach: ReturnType<typeof draftSecretReach>;
  scopes: ScopeDto[];
  agents: AgentDto[];
  triggers: TriggerDto[];
  selected: string[];
  displaced: string[];
  includeChildScopes: boolean;
}) {
  const { t } = useLingui();
  const byScope = new Map(reach.map((item) => [item.scope.id, item]));
  const prior = reach.find((item) => item.shadowed)?.shadowed;
  const inherited = scopes.find((scope) => scope.id === prior?.scopeId);
  const items = includeChildScopes
    ? reach.map(({ scope, nearer }) => ({
        id: scope.id,
        label: scope.name,
        description: nearer
          ? t`A nearer secret has this key.`
          : t`Eligible for grants.`,
        link: { to: "/scopes/$scope" as const, params: { scope: scope.slug } },
      }))
    : [];
  const recipients: RelatedRecord[] = [];
  const selectedIds = new Set(selected);
  for (const agent of agents) {
    const row = byScope.get(agent.scopeId);
    if (!row) continue;
    const loses = displaced.includes(agent.id);
    const gains = row.eligible && !row.nearer && selectedIds.has(agent.id);
    if (!loses && !gains) continue;
    const scopeName = row.scope.name;
    const change =
      loses && gains
        ? t`Switches to the new secret`
        : gains
          ? t`Gains a grant on the new secret`
          : t`Loses access to the inherited secret`;
    recipients.push({
      id: `agent:${agent.id}`,
      label: agent.name,
      description: t`Agent in ${scopeName}: ${change}`,
      link: { to: "/agents/$agentId", params: { agentId: agent.id } },
    });
  }
  const known = new Set(agents.map((agent) => agent.id));
  for (const id of displaced.filter((id) => !known.has(id)))
    recipients.push({
      id: `agent:${id}`,
      label: id,
      description: t`Loses access to the inherited secret`,
      link: { to: "/agents/$agentId", params: { agentId: id } },
    });
  for (const trigger of triggers) {
    const row = byScope.get(trigger.scopeId);
    if (!row?.shadowed?.triggerNames.includes(trigger.name)) continue;
    const scopeName = row.scope.name;
    recipients.push({
      id: `trigger:${trigger.id}`,
      label: trigger.name,
      description: t`Trigger in ${scopeName}: Keeps its grant on the original secret`,
      link: { to: "/triggers/$triggerId", params: { triggerId: trigger.id } },
    });
  }
  return (
    <>
      {inherited === undefined ? null : (
        <p className="text-sm text-muted-foreground">
          <Trans>
            This key will shadow the secret from <ScopeLink scope={inherited} />
            . Its grants do not transfer.
          </Trans>
        </p>
      )}
      <EligibilityRows title={t`Grant eligibility by scope`} items={items} />
      <EligibilityRows title={t`Affected recipients`} items={recipients} />
    </>
  );
}
