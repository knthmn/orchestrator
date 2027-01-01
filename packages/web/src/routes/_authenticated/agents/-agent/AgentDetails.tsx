import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { SubagentUsageSummary } from "@/components/agent-chat/SubagentUsage";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto, AgentMachineDto } from "@/definitions/agent.defn";
import type { SubagentUsageDto } from "@/definitions/subagent.defn";
import { orpc } from "@/lib/orpc";

import { AgentConnections } from "./AgentConnections";
import { GIB } from "./agentRows";
import { type MachineMetric, MachineSpark } from "./MachineSpark";
import { MachineState } from "./MachineState";

export function AgentDetails({
  agent,
  machine,
  kindLabel,
  pool,
  model,
  usage,
  usageStatus,
  creatorName,
}: {
  agent: AgentDto;
  machine: AgentMachineDto | undefined;
  kindLabel: string;
  pool: string | undefined;
  model: string | undefined;
  usage: SubagentUsageDto | undefined;
  usageStatus?: ReactNode;
  creatorName: string | undefined;
}) {
  const { t, i18n } = useLingui();
  const state = machine?.state ?? "off";
  const percent = new Intl.NumberFormat(i18n.locale, {
    style: "percent",
    maximumFractionDigits: 0,
  });
  const gib = new Intl.NumberFormat(i18n.locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const used = machine?.memoryUsedBytes;
  const total = machine?.memoryTotalBytes;
  const totalGib = total === undefined ? "" : gib.format(total / GIB);
  const creatorId = agent.createdByAgentId;
  const creator = creatorName ?? t`an archived agent`;
  return (
    <div className="flex flex-col gap-6">
      <Section
        title={<Trans>Machine</Trans>}
        action={
          <span className="text-sm text-muted-foreground" aria-live="polite">
            <MachineState state={state} />
          </span>
        }
      >
        <div className="flex flex-col gap-3">
          {state === "on" ? (
            <div className="flex flex-col gap-3">
              <Usage
                agentId={agent.id}
                metric="machine_cpu_percent"
                label={t`CPU, last hour`}
                max={1}
                value={
                  machine?.cpuPercent === undefined
                    ? undefined
                    : percent.format(machine.cpuPercent / 100)
                }
              />
              <Usage
                agentId={agent.id}
                metric="machine_memory_bytes"
                label={t`Memory, last hour`}
                max={total}
                value={
                  used === undefined
                    ? undefined
                    : `${gib.format(used / GIB)} GiB`
                }
                of={total === undefined ? undefined : t`of ${totalGib} GiB`}
              />
            </div>
          ) : state === "queued" ? (
            <p className="text-sm text-muted-foreground">
              <Trans>Waiting for a machine slot.</Trans>
            </p>
          ) : state === "off" && agent.archivedAt === null ? (
            <p className="text-sm text-muted-foreground">
              <Trans>Starts at the next tool call.</Trans>
            </p>
          ) : null}
          <Link
            to="/monitoring/agents"
            search={{ range: "1h", agent: [agent.id] }}
            className="self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            <Trans>Open in Monitoring</Trans>
          </Link>
        </div>
      </Section>
      <Section title={<Trans>Model</Trans>}>
        <p className="text-sm">
          {pool === undefined ? (
            <Trans>Pool unavailable</Trans>
          ) : (
            <Trans>
              Pool <span className="font-medium">{pool}</span>
            </Trans>
          )}
        </p>
        {model === undefined ? null : (
          <p className="mt-0.5 font-mono text-xs break-all text-muted-foreground">
            {model}
          </p>
        )}
      </Section>
      <Section title={<Trans>Tokens</Trans>}>
        <SubagentUsageSummary usage={usage} />
        {usageStatus}
      </Section>
      <AgentConnections agent={agent} />
      <dl className="divide-y border-t">
        <Row label={t`Kind`}>{kindLabel}</Row>
        <Row label={t`Tags`}>
          {agent.tags.length === 0 ? (
            <span className="text-muted-foreground">
              <Trans>None</Trans>
            </span>
          ) : (
            new Intl.ListFormat(i18n.locale, {
              style: "short",
              type: "unit",
            }).format(agent.tags)
          )}
        </Row>
        <Row label={t`Created`}>
          {creatorId === null ? (
            <RelativeTime date={agent.createdAt} />
          ) : (
            <Trans>
              <RelativeTime date={agent.createdAt} /> by{" "}
              <Link
                to="/agents/$agentId"
                params={{ agentId: creatorId }}
                className="underline underline-offset-4"
              >
                {creator}
              </Link>
            </Trans>
          )}
        </Row>
        <Row label={t`Address`}>
          <CopyAddress address={`#${agent.address}`} />
        </Row>
      </dl>
    </div>
  );
}

function Usage({
  agentId,
  metric,
  label,
  value,
  of,
  max,
}: {
  agentId: string;
  metric: MachineMetric;
  label: string;
  value: string | undefined;
  of?: string | undefined;
  max: number | undefined;
}) {
  const read = useQuery({
    ...orpc.monitoring.read.queryOptions({
      input: {
        metric,
        agentIds: [agentId],
        group: "all",
        range: "1h",
        stepSeconds: 60,
      },
    }),
    refetchInterval: 60_000,
  });
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="text-sm tabular-nums">
          <span className="font-medium">{value ?? "–"}</span>
          {of === undefined ? null : (
            <span className="text-muted-foreground"> {of}</span>
          )}
        </span>
      </div>
      <div className="mt-1">
        <MachineSpark
          data={read.data}
          max={max}
          failed={read.isError && read.data === undefined}
          className="h-9 w-full"
        />
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 py-1.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-end">{children}</dd>
    </div>
  );
}

function CopyAddress({ address }: { address: string }) {
  const { t } = useLingui();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timeout = setTimeout(() => {
      setState("idle");
    }, 2000);
    return () => {
      clearTimeout(timeout);
    };
  }, [state]);
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-mono text-xs">{address}</span>
      <Button
        variant="ghost"
        size="icon-xs"
        className="pointer-coarse:size-11"
        aria-label={
          state === "copied"
            ? t`Address copied`
            : state === "failed"
              ? t`Address could not be copied`
              : t`Copy address`
        }
        onClick={() => {
          navigator.clipboard.writeText(address).then(
            () => {
              setState("copied");
            },
            () => {
              setState("failed");
            },
          );
        }}
      >
        {state === "copied" ? (
          <CheckIcon aria-hidden />
        ) : (
          <CopyIcon aria-hidden />
        )}
      </Button>
    </span>
  );
}
