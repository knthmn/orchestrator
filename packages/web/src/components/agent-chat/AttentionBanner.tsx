import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";

import { useAgentAttention } from "@/components/agent-attention/useAttention";
import { pageWidth } from "@/components/page/Page";

import { ChatMarkdown } from "./ChatMarkdown";

export function AttentionBanner({ agentId }: { agentId: string }) {
  const { t, i18n } = useLingui();
  const attention = useAgentAttention(agentId).data;
  const since =
    attention === undefined || attention === null
      ? ""
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(attention.since);
  return (
    <div
      role="status"
      aria-label={t`Attention status`}
      className={cn(pageWidth, "pt-2 empty:hidden")}
    >
      {attention === undefined || attention === null ? null : (
        <section
          aria-label={t`Needs attention`}
          className="flex flex-col gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm sm:flex-row sm:items-start sm:gap-3 dark:border-amber-700 dark:bg-amber-950/30"
        >
          <span className="w-fit shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
            <Trans>Needs attention</Trans>
          </span>
          <div className="min-w-0 flex-1">
            <ChatMarkdown text={attention.reason} />
            <p className="text-xs text-muted-foreground">
              <Trans>Since {since}</Trans>
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
