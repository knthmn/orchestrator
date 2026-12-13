import { Combobox } from "@base-ui/react/combobox";
import { Trans } from "@lingui/react/macro";
import { CheckIcon, ChevronDownIcon } from "lucide-react";

import { AgentKind } from "@/definitions/agent.defn";
import type { ScopeColor } from "@/definitions/scope.defn";

import { AgentAvatar } from "./AgentAvatar";
import { useAgentKindLabels } from "./agentKindLabels";

export function AgentKindSelect({
  id,
  value,
  color,
  onValueChange,
  "aria-describedby": ariaDescribedBy,
}: {
  id?: string | undefined;
  value: AgentKind;
  color: ScopeColor | undefined;
  onValueChange: (value: AgentKind) => void;
  "aria-describedby"?: string | undefined;
}) {
  const labels = useAgentKindLabels();
  return (
    <Combobox.Root<AgentKind>
      items={AgentKind.options}
      value={value}
      autoHighlight
      itemToStringLabel={(kind) => labels[kind].label}
      filter={(kind, query) => {
        const needle = query.trim().toLowerCase();
        if (needle === "") return true;
        const { label, meaning } = labels[kind];
        return `${label} ${meaning}`.toLowerCase().includes(needle);
      }}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <div className="relative flex h-9 w-full items-center rounded-md border border-input bg-transparent shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <AgentAvatar
          kind={value}
          color={color}
          size={20}
          className="pointer-events-none absolute start-2"
        />
        <Combobox.Input
          id={id}
          aria-describedby={ariaDescribedBy}
          className="h-full w-full min-w-0 rounded-md bg-transparent ps-9 pe-8 text-sm outline-none"
        />
        <Combobox.Trigger
          aria-hidden
          tabIndex={-1}
          className="absolute end-1 flex size-7 items-center justify-center text-muted-foreground"
        >
          <ChevronDownIcon className="size-4" />
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="isolate z-50">
          <Combobox.Popup className="max-h-80 w-(--anchor-width) min-w-72 overflow-y-auto rounded-md bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10">
            <Combobox.Empty className="px-2 py-1.5 text-sm text-muted-foreground empty:hidden">
              <Trans>No kind matches.</Trans>
            </Combobox.Empty>
            <Combobox.List>
              {(kind: AgentKind) => (
                <Combobox.Item
                  key={kind}
                  value={kind}
                  className="relative flex cursor-default items-center gap-2 rounded-sm py-1.5 ps-2 pe-8 text-sm outline-hidden select-none data-highlighted:bg-accent"
                >
                  <AgentAvatar kind={kind} color={color} size={20} />
                  <span>{labels[kind].label}</span>
                  <span className="truncate text-muted-foreground">
                    {labels[kind].meaning}
                  </span>
                  <Combobox.ItemIndicator className="absolute end-2 flex size-4 items-center justify-center">
                    <CheckIcon className="size-4" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
