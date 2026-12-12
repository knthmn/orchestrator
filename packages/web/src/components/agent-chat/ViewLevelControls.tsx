import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
} from "lucide-react";
import { type ReactNode, useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ViewLevel } from "@/definitions/agent.defn";
import { useViewLevelLabels } from "@/hooks/useViewLevelLabels";

import { useSenderName } from "./QuotedMessages";
import type { FoldSender, ViewRow } from "./viewLevels";

export function ViewLevelSwitch({
  level,
  chosen,
  resetLabel,
  onChoose,
  onReset,
}: {
  level: ViewLevel;
  chosen: boolean;
  resetLabel: string;
  onChoose: (level: ViewLevel) => void;
  onReset: () => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const { t } = useLingui();
  const levelName = useViewLevelLabels();
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <span className="text-xs text-muted-foreground">
        <Trans>View</Trans>
      </span>
      <div
        ref={group}
        role="radiogroup"
        tabIndex={-1}
        aria-label={t`View`}
        className="inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5 text-xs"
        onKeyDown={(event) => {
          const options = ViewLevel.options;
          const index = options.indexOf(level);
          const step =
            event.key === "ArrowRight" || event.key === "ArrowDown"
              ? 1
              : event.key === "ArrowLeft" || event.key === "ArrowUp"
                ? -1
                : 0;
          if (step === 0) return;
          event.preventDefault();
          const next =
            options[(index + step + options.length) % options.length];
          if (next === undefined) return;
          onChoose(next);
          const group = event.currentTarget;
          requestAnimationFrame(() => {
            group.querySelector<HTMLElement>(`[data-level="${next}"]`)?.focus();
          });
        }}
      >
        {ViewLevel.options.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            data-level={option}
            aria-checked={level === option}
            tabIndex={level === option ? 0 : -1}
            onClick={() => {
              onChoose(option);
            }}
            className={cn(
              "min-w-12 rounded px-2.5 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
              level === option
                ? "bg-background font-medium text-foreground ring-1 ring-border ring-inset"
                : "text-muted-foreground hover:bg-muted",
            )}
          >
            {levelName(option)}
          </button>
        ))}
      </div>
      <span className="inline-flex size-8 shrink-0 items-center justify-center pointer-coarse:size-11">
        {chosen ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="pointer-coarse:size-11"
                  aria-label={resetLabel}
                  onClick={() => {
                    onReset();
                    requestAnimationFrame(() => {
                      group.current
                        ?.querySelector<HTMLElement>("[aria-checked=true]")
                        ?.focus();
                    });
                  }}
                >
                  <RotateCcwIcon aria-hidden />
                </Button>
              }
            />
            <TooltipContent>{resetLabel}</TooltipContent>
          </Tooltip>
        ) : null}
      </span>
    </div>
  );
}

export function FoldRow({
  row,
  open,
  onToggle,
  children,
}: {
  row: Extract<ViewRow, { type: "fold" }>;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const senderName = useSenderName();
  const foldSenderName = (sender: FoldSender): string => {
    if (sender.type === "sender") return senderName(sender.from);
    const name = sender.name;
    return t`subagent ${name}`;
  };
  const contentId = useId();
  const Icon = open ? ChevronDownIcon : ChevronRightIcon;
  const range = timeRange(i18n.locale, row.first, row.last);
  const calls = row.toolCalls;
  const hidden = row.members.length;
  const running = row.running;
  const runningName =
    running === undefined
      ? undefined
      : running.type === "tool"
        ? running.name
        : undefined;
  return (
    <div className="rounded-lg border border-dashed">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-start text-sm text-muted-foreground hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        {row.senders.map((sender) => (
          <span
            key={JSON.stringify(sender)}
            className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground"
          >
            {foldSenderName(sender)}
          </span>
        ))}
        <span>
          {calls > 0 ? (
            <Plural value={calls} one="# tool call" other="# tool calls" />
          ) : (
            <Plural
              value={hidden}
              one="# hidden entry"
              other="# hidden entries"
            />
          )}
        </span>
        {running === undefined ? null : (
          <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
            {runningName === undefined ? (
              <Trans>Working</Trans>
            ) : (
              <Trans>Running {runningName}</Trans>
            )}
          </span>
        )}
        {range === "" ? null : <span className="ms-auto text-xs">{range}</span>}
      </button>
      <div
        id={contentId}
        hidden={!open}
        className="flex flex-col gap-4 border-t px-3 py-3"
      >
        {open ? children : null}
      </div>
    </div>
  );
}

function timeRange(
  locale: string,
  first: string | undefined,
  last: string | undefined,
): string {
  if (first === undefined) return "";
  const start = new Date(first);
  const end = last === undefined ? start : new Date(last);
  const sameDay = start.toDateString() === end.toDateString();
  const today = start.toDateString() === new Date().toDateString();
  const format = new Intl.DateTimeFormat(
    locale,
    sameDay && today
      ? { timeStyle: "short" }
      : { dateStyle: "medium", timeStyle: "short" },
  );
  return end.getTime() === start.getTime()
    ? format.format(start)
    : format.formatRange(start, end);
}
