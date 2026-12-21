import { Switch } from "@base-ui/react/switch";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { useId, useMemo } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { AgentName, agentNameMessage } from "@/components/agent/AgentName";
import {
  MultiSelect,
  SearchableSelect,
  type SelectOption,
} from "@/components/ui/searchable-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { sortedScopes } from "@/lib/scopes";

type AgentLike = Pick<
  AgentDto,
  "id" | "name" | "role" | "scopeId" | "archivedAt"
> &
  Partial<Pick<AgentDto, "kind">>;
type ScopeLike = Pick<ScopeDto, "id" | "name"> &
  Partial<Pick<ScopeDto, "color">>;

export function agentOptions(
  translate: I18n["_"],
  agents: AgentLike[],
  scopes: ScopeLike[],
  { showArchived, keep }: { showArchived: boolean; keep: string[] },
): SelectOption[] {
  const order = new Map(
    sortedScopes(scopes).map((scope, index) => [scope.id, index]),
  );
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
  return agents
    .filter(
      (agent) =>
        showArchived || agent.archivedAt === null || keep.includes(agent.id),
    )
    .toSorted(
      (a, b) =>
        (order.get(a.scopeId) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(b.scopeId) ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name),
    )
    .flatMap((agent) => {
      const scope = byId.get(agent.scopeId);
      if (!scope) return [];
      const { name } = agent;
      const scopeName = scope.name;
      const description = [
        agent.role,
        agent.archivedAt === null ? "" : translate(msg`Archived`),
      ]
        .filter(Boolean)
        .join(", ");
      return [
        {
          value: agent.id,
          label: name,
          selectedLabel: translate(agentNameMessage(name, scopeName)),
          renderSelected: (wrap: boolean) => (
            <AgentName name={name} scopeName={scopeName} wrap={wrap} />
          ),
          description: description || undefined,
          group: scopeName,
          leading: <AgentAvatar kind={agent.kind} color={scope.color} />,
        },
      ];
    });
}

function ArchivedSwitch({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between px-3 py-2 text-sm">
      <label htmlFor={id}>
        <Trans>Show archived</Trans>
      </label>
      <Switch.Root
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full bg-input outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 data-checked:bg-primary"
      >
        <Switch.Thumb className="block size-3 translate-x-0.5 rounded-full bg-background transition-transform duration-100 data-checked:translate-x-3.5" />
      </Switch.Root>
    </div>
  );
}

interface AgentPickerBase {
  agents: AgentLike[];
  scopes: ScopeLike[];
  showArchived?: boolean | undefined;
  onShowArchivedChange?: ((show: boolean) => void) | undefined;
  label?: string | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-describedby"?: string | undefined;
}

export function AgentPicker({
  agents,
  scopes,
  showArchived = false,
  onShowArchivedChange,
  value,
  onValueChange,
  label,
  ...props
}: AgentPickerBase & {
  value: string | null;
  onValueChange: (value: string) => void;
}) {
  const { _: translate } = useLingui();
  const options = useMemo(
    () =>
      agentOptions(translate, agents, scopes, {
        showArchived,
        keep: value === null ? [] : [value],
      }),
    [agents, scopes, showArchived, value, translate],
  );
  return (
    <SearchableSelect
      {...props}
      required
      label={label ?? translate(msg`Agent`)}
      options={options}
      unknownLabel={translate(msg`Agent unavailable`)}
      value={value}
      onValueChange={onValueChange}
      searchPlaceholder={translate(msg`Search agents`)}
      placeholder={translate(msg`Select an agent`)}
      footer={
        onShowArchivedChange === undefined ? undefined : (
          <ArchivedSwitch
            checked={showArchived}
            onCheckedChange={onShowArchivedChange}
          />
        )
      }
    />
  );
}

export function MultiAgentPicker({
  agents,
  scopes,
  showArchived = false,
  onShowArchivedChange,
  value,
  onValueChange,
  label,
  variant,
  ...props
}: AgentPickerBase & {
  variant?: "filter" | "field" | undefined;
  value: string[];
  onValueChange: (value: string[]) => void;
}) {
  const { _: translate } = useLingui();
  const options = useMemo(
    () =>
      agentOptions(translate, agents, scopes, { showArchived, keep: value }),
    [agents, scopes, showArchived, value, translate],
  );
  return (
    <MultiSelect
      {...props}
      label={label ?? translate(msg`Agent`)}
      options={options}
      unknownLabel={translate(msg`Agent unavailable`)}
      value={value}
      onValueChange={onValueChange}
      variant={variant}
      selectAll={variant === "field"}
      searchPlaceholder={translate(msg`Search agents`)}
      footer={
        onShowArchivedChange === undefined ? undefined : (
          <ArchivedSwitch
            checked={showArchived}
            onCheckedChange={onShowArchivedChange}
          />
        )
      }
    />
  );
}
