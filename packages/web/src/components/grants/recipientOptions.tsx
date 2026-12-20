import type { I18n } from "@lingui/core";
import { ClockIcon } from "lucide-react";

import { ScopeDot } from "@/components/scope/ScopeDot";
import { agentOptions } from "@/components/ui/agent-picker";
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
  i18n,
  keepAgentIds = [],
  agents,
  scopes,
  triggers = [],
  labels,
}: {
  i18n: I18n;
  keepAgentIds?: string[];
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
    ...agentOptions(i18n._.bind(i18n), agents, scopes, {
      showArchived: false,
      keep: keepAgentIds,
    }).map((option) => {
      const value = recipientValue({ kind: "agent", id: option.value });
      return {
        ...option,
        value,
        description: granted.has(value)
          ? [option.description, labels.granted].filter(Boolean).join(", ")
          : option.description,
      };
    }),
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
