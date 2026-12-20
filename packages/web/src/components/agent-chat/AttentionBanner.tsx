import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";
import { useId, useState } from "react";

import { useAgentAttention } from "@/components/agent-attention/useAttention";
import { ErrorState } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AttentionDto } from "@/definitions/attention.defn";

import { ChatMarkdown } from "./ChatMarkdown";

export function AttentionBanner({
  agentId,
  className,
}: {
  agentId: string;
  className?: string;
}) {
  const { t } = useLingui();
  const query = useAgentAttention(agentId);
  const attention = query.data;
  if (query.isPending) return null;
  const error = query.isError ? (
    <ErrorState
      message={t`The attention status could not be loaded.`}
      variant={attention === undefined ? "section" : "inline"}
      isRetrying={query.isFetching}
      onRetry={() => {
        void query.refetch();
      }}
    />
  ) : null;
  if (attention === undefined || attention === null)
    return error === null ? null : <div className={className}>{error}</div>;
  return (
    <div data-slot="attention-notice" className={cn("space-y-2", className)}>
      <AttentionNotice attention={attention} />
      {error}
    </div>
  );
}

function AttentionNotice({ attention }: { attention: AttentionDto }) {
  const { t } = useLingui();
  const reasonId = useId();
  const [expanded, setExpanded] = useState(false);
  const collapsible =
    attention.reason.length > 160 || attention.reason.includes("\n");
  return (
    <section
      role="status"
      aria-label={t`Attention status`}
      className="space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <StateIndicator state="attention">
          <Trans>Needs attention</Trans>
        </StateIndicator>
        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <RelativeTime date={attention.since} />
          {collapsible ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="pointer-coarse:size-11"
                    aria-label={
                      expanded ? t`Collapse reason` : t`Show full reason`
                    }
                    aria-controls={reasonId}
                    aria-expanded={expanded}
                    onClick={() => {
                      setExpanded(!expanded);
                    }}
                  >
                    <ChevronDownIcon
                      aria-hidden
                      className={cn(expanded && "rotate-180")}
                    />
                  </Button>
                }
              />
              <TooltipContent>
                {expanded ? t`Collapse reason` : t`Show full reason`}
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      </div>
      <div
        id={reasonId}
        className={cn(
          "min-w-0 text-sm leading-relaxed",
          collapsible && !expanded && "max-h-[2lh] overflow-hidden",
        )}
        onFocusCapture={() => {
          setExpanded(true);
        }}
      >
        <ChatMarkdown text={attention.reason} />
      </div>
    </section>
  );
}
