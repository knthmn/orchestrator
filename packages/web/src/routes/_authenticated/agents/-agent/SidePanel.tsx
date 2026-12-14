import { Tabs } from "@base-ui/react/tabs";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

export type PanelTab = "subagents" | "details";

const tabClass =
  "-mb-px inline-flex h-10 items-center gap-1.5 border-b-2 border-transparent text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:border-foreground data-active:font-medium data-active:text-foreground";

export function SidePanel({
  tab,
  onTabChange,
  subagentCount,
  working,
  subagents,
  details,
}: {
  tab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  subagentCount: number | undefined;
  working: boolean;
  subagents: ReactNode;
  details: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <Tabs.Root
      value={tab}
      onValueChange={(value: PanelTab) => {
        onTabChange(value);
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <Tabs.List
        aria-label={t`Agent panel`}
        className="flex shrink-0 gap-4 border-b px-5"
      >
        <Tabs.Tab value="subagents" className={tabClass}>
          <Trans>Subagents</Trans>
          {subagentCount === undefined ? null : (
            <span className="font-normal text-muted-foreground tabular-nums">
              {subagentCount}
            </span>
          )}
          {working ? (
            <span
              aria-hidden
              className="size-1.5 rounded-full bg-working motion-safe:animate-pulse"
            />
          ) : null}
        </Tabs.Tab>
        <Tabs.Tab value="details" className={tabClass}>
          <Trans>Details</Trans>
        </Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel
        value="subagents"
        className="relative min-h-0 flex-1 overflow-y-auto px-2 pt-3 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {subagents}
      </Tabs.Panel>
      <Tabs.Panel
        value="details"
        className="relative min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {details}
      </Tabs.Panel>
    </Tabs.Root>
  );
}
