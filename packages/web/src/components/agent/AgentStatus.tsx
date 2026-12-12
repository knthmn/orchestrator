import { Trans } from "@lingui/react/macro";

import { StateIndicator } from "@/components/page/StateIndicator";

export function AgentStatus({
  work,
  machine,
  needsAttention = false,
}: {
  work: "working" | "failed" | "idle" | "archived";
  machine: "on" | "starting" | "off";
  needsAttention?: boolean;
}) {
  const label = {
    working: <Trans>Working</Trans>,
    failed: <Trans>Failed</Trans>,
    idle: <Trans>Idle</Trans>,
    archived: <Trans>Archived</Trans>,
  }[work];
  const machineLabel = {
    on: <Trans>Machine on</Trans>,
    starting: <Trans>Machine starting</Trans>,
    off: <Trans>Machine off</Trans>,
  }[machine];
  return (
    <div className="flex flex-col items-start gap-1">
      {needsAttention ? (
        <StateIndicator state="attention">
          <Trans>Needs attention</Trans>
        </StateIndicator>
      ) : null}
      <StateIndicator
        state={work === "working" || work === "failed" ? work : "quiet"}
      >
        {label}
      </StateIndicator>
      <span className="text-xs leading-5 whitespace-nowrap text-muted-foreground">
        {machineLabel}
      </span>
    </div>
  );
}
