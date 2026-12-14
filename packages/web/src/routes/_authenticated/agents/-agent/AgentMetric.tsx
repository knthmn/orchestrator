import { Popover } from "@base-ui/react/popover";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useId, useState } from "react";

import { MetricGraph } from "@/components/monitoring/MetricGraph";
import { Button } from "@/components/ui/button";
import { orpc } from "@/lib/orpc";

export function AgentMetric({
  agentId,
  metric,
  className,
}: {
  agentId: string;
  metric: "machine_memory_bytes" | "machine_cpu_percent";
  className?: string;
}) {
  const { t } = useLingui();
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground",
        className,
      )}
    >
      <span>{metric === "machine_cpu_percent" ? t`CPU` : t`Memory`}</span>
      <span className="text-foreground">
        <Fact agentId={agentId} metric={metric} />
      </span>
    </span>
  );
}

function Fact({
  agentId,
  metric,
}: {
  agentId: string;
  metric: "machine_memory_bytes" | "machine_cpu_percent";
}) {
  const { t } = useLingui();
  const description = useId();
  const [open, setOpen] = useState(false);
  const read = useQuery(
    orpc.monitoring.read.queryOptions({
      input: {
        metric,
        agentIds: [agentId],
        group: "all",
        range: "1h",
        stepSeconds: 10,
      },
      refetchInterval: 10000,
    }),
  );
  const title = metric === "machine_cpu_percent" ? t`CPU` : t`Memory`;
  const error = read.isError ? (
    <span role="alert" className="text-xs">
      {t`${title} history unavailable.`}{" "}
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          void read.refetch();
        }}
      >
        <Trans>Retry</Trans>
      </Button>
    </span>
  ) : null;
  if (!read.data && error) return error;
  if (!read.data)
    return (
      <span className="inline-block h-6 w-16 rounded bg-muted" role="status">
        <span className="sr-only">{t`Loading ${title}`}</span>
      </span>
    );
  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          openOnHover
          delay={0}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) setOpen(true);
          }}
          className="rounded-sm px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          aria-label={t`Show ${title} history`}
          aria-describedby={description}
        >
          <MetricGraph data={read.data} compact agent valueId={description} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" sideOffset={4} className="z-50">
            <Popover.Popup className="w-[min(24rem,calc(100vw-2rem))] space-y-2 rounded-md border bg-popover p-4 shadow-md">
              <Popover.Title className="text-heading">
                <Trans>Last hour</Trans>
              </Popover.Title>
              <MetricGraph data={read.data} agent />
              <Link
                to="/monitoring"
                search={{ range: "1h", group: "all", agent: [agentId] }}
                className="text-sm underline"
              >
                <Trans>Open agent in Monitoring</Trans>
              </Link>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {error}
    </>
  );
}
