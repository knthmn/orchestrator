import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";

import type { TriggerDto } from "@/definitions/trigger.defn";

import { AgentNameById } from "./AgentName";

export function WakesSummary({
  targets,
  compact = false,
}: {
  targets: TriggerDto["targets"];
  compact?: boolean;
}) {
  const { t } = useLingui();
  const [first] = targets;
  if (first === undefined) return null;
  const rest = targets.length - 1;
  const name = (
    <Link
      to="/agents/$agentId"
      params={{ agentId: first.agentId }}
      className={cn(
        "min-w-0 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
        compact && "pointer-coarse:inline-block pointer-coarse:py-1",
      )}
    >
      <AgentNameById
        agentId={first.agentId}
        {...(compact ? { wrap: true } : { stacked: true })}
      />
    </Link>
  );
  const more =
    rest === 0 ? null : (
      <span className="shrink-0 leading-tight text-muted-foreground tabular-nums">
        <span aria-hidden>+{rest}</span>
        <span className="sr-only">
          {t`${plural(rest, {
            one: "and # more agent",
            other: "and # more agents",
          })}`}
        </span>
      </span>
    );
  return compact ? (
    <p className="whitespace-normal">
      {name} {more}
    </p>
  ) : (
    <div className="flex min-w-0 items-start gap-1.5">
      {name}
      {more}
    </div>
  );
}
