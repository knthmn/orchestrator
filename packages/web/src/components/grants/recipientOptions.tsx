import { ClockIcon } from "lucide-react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { ScopeDot } from "@/components/scope/ScopeDot";
import type { SelectOption } from "@/components/ui/searchable-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { GrantRecipient } from "@/definitions/grant.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { sortedScopes } from "@/lib/scopes";

export type RecipientValue =
  | `scope:${string}`
  | `agent:${string}`
  | `trigger:${string}`;

export function recipientValue(recipient: GrantRecipient): RecipientValue {
  return `${recipient.kind}:${recipient.id}`;
}

export function parseRecipient(value: RecipientValue): GrantRecipient {
  const [kind, id] = value.split(":") as [GrantRecipient["kind"], string];
  return { kind, id };
}

export function recipientOptions({
  agents,
  scopes,
  triggers = [],
  labels,
}: {
  agents: Pick<
    AgentDto,
    "id" | "name" | "role" | "kind" | "scopeId" | "archivedAt"
  >[];
  scopes: Pick<ScopeDto, "id" | "name" | "color">[];
  triggers?: Pick<TriggerDto, "id" | "name">[];
  labels: {
    scopes: string;
    triggers?: string;
    agentCount: (count: number) => string;
    granted: string;
  };
}): (granted: Set<RecipientValue>) => SelectOption<RecipientValue>[] {
  const ordered = sortedScopes(scopes);
  const active = agents.filter((agent) => agent.archivedAt === null);
  return (granted) => [
    ...ordered.map((scope) => {
      const value = recipientValue({ kind: "scope", id: scope.id });
      const count = active.filter((agent) => agent.scopeId === scope.id).length;
      return {
        value,
        label: scope.name,
        description: [
          labels.agentCount(count),
          ...(granted.has(value) ? [labels.granted] : []),
        ].join(", "),
        group: labels.scopes,
        leading: <ScopeDot color={scope.color} />,
      };
    }),
    ...ordered.flatMap((scope) =>
      active
        .filter((agent) => agent.scopeId === scope.id)
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map((agent) => {
          const value = recipientValue({ kind: "agent", id: agent.id });
          const parts = [
            ...(agent.role === "" ? [] : [agent.role]),
            ...(granted.has(value) ? [labels.granted] : []),
          ];
          return {
            value,
            label: agent.name,
            description: parts.length === 0 ? undefined : parts.join(", "),
            group: scope.name,
            leading: (
              <AgentAvatar kind={agent.kind} color={scope.color} size={20} />
            ),
          };
        }),
    ),
    ...triggers
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map((trigger) => {
        const value = recipientValue({ kind: "trigger", id: trigger.id });
        return {
          value,
          label: trigger.name,
          description: granted.has(value) ? labels.granted : undefined,
          group: labels.triggers ?? "",
          leading: (
            <ClockIcon aria-hidden className="size-4 text-muted-foreground" />
          ),
        };
      }),
  ];
}
