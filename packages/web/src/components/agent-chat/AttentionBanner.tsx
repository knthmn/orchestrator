import { Trans, useLingui } from "@lingui/react/macro";

import { useAgentAttention } from "@/components/agent-attention/useAttention";
import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { RelativeTime } from "@/components/ui/relative-time";

import { ChatMarkdown } from "./ChatMarkdown";

export function AttentionBanner({ agentId }: { agentId: string }) {
  const { t } = useLingui();
  const query = useAgentAttention(agentId);
  const attention = query.data;
  if (query.isPending)
    return <SkeletonRows rows={1} label={t`Loading attention status`} />;
  const error = query.isError ? (
    <ErrorState
      message={t`The attention status could not be loaded.`}
      isRetrying={query.isFetching}
      onRetry={() => {
        void query.refetch();
      }}
    />
  ) : null;
  if (attention === undefined || attention === null) return error;
  return (
    <div className="space-y-2">
      <section
        role="status"
        aria-label={t`Attention status`}
        className="flex flex-col items-start gap-2 rounded-md border p-3 sm:flex-row sm:gap-4"
      >
        <StateIndicator state="attention">
          <Trans>Needs attention</Trans>
        </StateIndicator>
        <div className="min-w-0 flex-1">
          <ChatMarkdown text={attention.reason} />
        </div>
        <span className="text-xs text-muted-foreground">
          <RelativeTime date={attention.since} />
        </span>
      </section>
      {error}
    </div>
  );
}
