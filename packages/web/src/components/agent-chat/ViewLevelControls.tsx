import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  PinIcon,
  RotateCcwIcon,
} from "lucide-react";
import { type ReactNode, useId } from "react";

import { Button } from "@/components/ui/button";
import { formatExactTime } from "@/components/ui/relative-time";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ViewLevel } from "@/definitions/agent.defn";
import { useViewLevelLabels } from "@/hooks/useViewLevelLabels";
import { formatDuration } from "@/lib/duration";

import { useSenderName } from "./QuotedMessages";
import type { FoldSender, ViewRow } from "./viewLevels";

export function ViewLevelSwitch({
  level,
  onChoose,
  label = true,
  children,
}: {
  level: ViewLevel;
  onChoose: (level: ViewLevel) => void;
  label?: boolean;
  children?: ReactNode;
}) {
  const { t } = useLingui();
  const levelName = useViewLevelLabels();
  return (
    <div data-view-switch className="flex shrink-0 items-center gap-1.5">
      {label ? (
        <span className="text-xs text-muted-foreground">
          <Trans>View</Trans>
        </span>
      ) : null}
      <div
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
        {children}
      </span>
    </div>
  );
}

function focusChecked(from: HTMLElement) {
  focusCheckedIn(from.closest("[data-view-switch]"));
}

function focusCheckedIn(container: Element | null) {
  requestAnimationFrame(() => {
    container
      ?.querySelector<HTMLElement>("[role=radio][aria-checked=true]")
      ?.focus();
  });
}

export function ResetViewButton({
  label,
  onReset,
}: {
  label: string;
  onReset: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label={label}
            onClick={(event) => {
              onReset();
              focusChecked(event.currentTarget);
            }}
          >
            <RotateCcwIcon aria-hidden />
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function DefaultViewPin({
  level,
  defaultLevel,
  isPending,
  onMakeDefault,
}: {
  level: ViewLevel;
  defaultLevel: ViewLevel;
  isPending: boolean;
  onMakeDefault: () => Promise<boolean>;
}) {
  const { t } = useLingui();
  const levelName = useViewLevelLabels();
  const name = levelName(level);
  if (level === defaultLevel) {
    const label = t`${name} is the default view`;
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              role="img"
              aria-label={label}
              className="inline-flex size-8 items-center justify-center text-foreground"
            >
              <PinIcon aria-hidden className="size-4 fill-current" />
            </span>
          }
        />
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  }
  const label = t`Make ${name} the default view`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground pointer-coarse:size-11"
            aria-label={label}
            isPending={isPending}
            onClick={(event) => {
              const button = event.currentTarget;
              const container = button.closest("[data-view-switch]");
              void onMakeDefault().then((saved) => {
                if (saved) focusCheckedIn(container);
              });
            }}
          >
            <PinIcon aria-hidden />
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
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
  const calls = row.toolCalls;
  const hidden = row.members.length;
  const messages = row.messages;
  const named = new Intl.ListFormat(i18n.locale, {
    style: "short",
    type: "unit",
  }).format(row.senders.slice(0, 2).map(foldSenderName));
  const more = row.senders.length - 2;
  const running = row.running;
  const runningName =
    running === undefined
      ? undefined
      : running.type === "tool"
        ? running.name
        : undefined;
  const span = foldSpan(i18n.locale, row.first, row.last);
  const spanEnd = span?.end;
  return (
    <div className="border-s-2 ps-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={onToggle}
        className="flex w-full min-w-0 items-center gap-2 rounded-md py-1.5 pe-1 text-start text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {calls > 0 ? (
            <Plural value={calls} one="# tool call" other="# tool calls" />
          ) : messages === 0 ? (
            <Plural
              value={hidden}
              one="# hidden entry"
              other="# hidden entries"
            />
          ) : null}
          {calls > 0 && messages > 0 ? ", " : null}
          {messages === 0 ? null : more > 0 ? (
            <Plural
              value={messages}
              one={`# message from ${named} and ${more} more`}
              other={`# messages from ${named} and ${more} more`}
            />
          ) : (
            <Plural
              value={messages}
              one={`# message from ${named}`}
              other={`# messages from ${named}`}
            />
          )}
        </span>
        {running === undefined ? (
          span === undefined ? null : (
            <span className="shrink-0 text-xs tabular-nums" title={span.end}>
              {span.label}
              {spanEnd === undefined ? null : (
                <span className="sr-only">
                  {", "}
                  <Trans>until {spanEnd}</Trans>
                </span>
              )}
            </span>
          )
        ) : (
          <span className="flex shrink-0 items-center gap-1 text-xs text-working">
            <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
            {runningName === undefined ? (
              <Trans>Working</Trans>
            ) : (
              <Trans>Running {runningName}</Trans>
            )}
          </span>
        )}
      </button>
      <div id={contentId} hidden={!open} className="flex flex-col gap-4 py-3">
        {open ? children : null}
      </div>
    </div>
  );
}

function foldSpan(
  locale: string,
  first: string | undefined,
  last: string | undefined,
): { label: string; end: string | undefined } | undefined {
  if (first === undefined) return undefined;
  const start = new Date(first);
  const end = last === undefined ? start : new Date(last);
  const now = new Date();
  const time = new Intl.DateTimeFormat(
    locale,
    start.toDateString() === now.toDateString()
      ? { hour: "numeric", minute: "2-digit" }
      : start.getFullYear() === now.getFullYear()
        ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
        : { dateStyle: "medium", timeStyle: "short" },
  );
  const elapsed = end.getTime() - start.getTime();
  if (elapsed < 1000) return { label: time.format(start), end: undefined };
  return {
    label: `${time.format(start)}, ${formatDuration(locale, elapsed)}`,
    end: formatExactTime(locale, end),
  };
}
