import { Combobox } from "@base-ui/react/combobox";
import { Trans } from "@lingui/react/macro";
import { CheckIcon, ChevronDownIcon } from "lucide-react";

import { AgentIcon } from "@/definitions/agent.defn";
import type { ScopeColor } from "@/definitions/scope.defn";

import { AgentAvatar } from "./AgentAvatar";
import { useAgentIconLabels } from "./agentIconLabels";

export function AgentIconSelect({
  id,
  value,
  color,
  onValueChange,
  "aria-describedby": ariaDescribedBy,
}: {
  id?: string | undefined;
  value: AgentIcon;
  color: ScopeColor | undefined;
  onValueChange: (value: AgentIcon) => void;
  "aria-describedby"?: string | undefined;
}) {
  const labels = useAgentIconLabels();
  return (
    <Combobox.Root<AgentIcon>
      items={AgentIcon.options}
      value={value}
      autoHighlight
      itemToStringLabel={(icon) => labels[icon].label}
      filter={(icon, query) => {
        const needle = query.trim().toLowerCase();
        if (needle === "") return true;
        const { label, meaning } = labels[icon];
        return `${label} ${meaning}`.toLowerCase().includes(needle);
      }}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <div className="relative flex h-9 w-full items-center rounded-md border border-input bg-transparent shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <AgentAvatar
          icon={value}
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
              <Trans>No icon matches.</Trans>
            </Combobox.Empty>
            <Combobox.List>
              {(icon: AgentIcon) => (
                <Combobox.Item
                  key={icon}
                  value={icon}
                  className="relative flex cursor-default items-center gap-2 rounded-sm py-1.5 ps-2 pe-8 text-sm outline-hidden select-none data-highlighted:bg-accent"
                >
                  <AgentAvatar icon={icon} color={color} size={20} />
                  <span>{labels[icon].label}</span>
                  <span className="truncate text-muted-foreground">
                    {labels[icon].meaning}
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
