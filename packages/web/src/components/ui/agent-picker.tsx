import { Switch } from "@base-ui/react/switch";
import { Trans, useLingui } from "@lingui/react/macro";
import { useId, useMemo } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import {
  MultiSelect,
  SearchableSelect,
  type SelectOption,
} from "@/components/ui/searchable-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { scopeTree } from "@/lib/scopeTree";

type AgentLike = Pick<
  AgentDto,
  "id" | "name" | "role" | "scopeId" | "archivedAt"
> &
  Partial<Pick<AgentDto, "kind">>;
type ScopeLike = Pick<ScopeDto, "id" | "parentId" | "name"> &
  Partial<Pick<ScopeDto, "color">>;

export function agentOptions(
  agents: AgentLike[],
  scopes: ScopeLike[],
  { showArchived, keep }: { showArchived: boolean; keep: string[] },
): SelectOption[] {
  const order = new Map(
    scopeTree(scopes).map(({ scope }, index) => [scope.id, index]),
  );
  const names = new Map(scopes.map((scope) => [scope.id, scope.name]));
  const colors = new Map(scopes.map((scope) => [scope.id, scope.color]));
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
    .map((agent) => ({
      value: agent.id,
      label: agent.name,
      description: agent.role === "" ? undefined : agent.role,
      group: names.get(agent.scopeId),
      leading: (
        <AgentAvatar
          kind={agent.kind}
          color={colors.get(agent.scopeId)}
          size={20}
        />
      ),
    }));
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
  const { t } = useLingui();
  const options = useMemo(
    () =>
      agentOptions(agents, scopes, {
        showArchived,
        keep: value === null ? [] : [value],
      }),
    [agents, scopes, showArchived, value],
  );
  return (
    <SearchableSelect
      {...props}
      required
      label={label ?? t`Agent`}
      options={options}
      value={value}
      onValueChange={onValueChange}
      searchPlaceholder={t`Search agents`}
      placeholder={t`Select an agent`}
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
  const { t } = useLingui();
  const options = useMemo(
    () => agentOptions(agents, scopes, { showArchived, keep: value }),
    [agents, scopes, showArchived, value],
  );
  return (
    <MultiSelect
      {...props}
      label={label ?? t`Agent`}
      options={options}
      value={value}
      onValueChange={onValueChange}
      variant={variant}
      selectAll={variant === "field"}
      searchPlaceholder={t`Search agents`}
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
