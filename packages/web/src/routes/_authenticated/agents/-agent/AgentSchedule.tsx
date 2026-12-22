import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useRef, useState } from "react";

import { clampPage } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch } from "@/components/page/ListToolbar";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { ReminderDto } from "@/definitions/reminder.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { useRecurrenceLabel } from "@/hooks/useRecurrenceLabel";

import { ReminderDialog } from "./ReminderDialog";
import type { AgentScheduleState } from "./useAgentSchedule";

const PAGE_SIZE = 5;
const SEARCH_ABOVE = 10;

export function AgentSchedule({ schedule }: { schedule: AgentScheduleState }) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [reminderPage, setReminderPage] = useState(1);
  const [triggerPage, setTriggerPage] = useState(1);
  const [opened, setOpened] = useState<ReminderDto>();
  const [notice, setNotice] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const { data } = schedule;

  if (data === undefined)
    return schedule.isError ? (
      <ErrorState
        message={t`The schedule could not be loaded.`}
        onRetry={schedule.refetch}
        isRetrying={schedule.isFetching}
      />
    ) : (
      <SkeletonRows variant="prose" label={t`Loading schedule`} />
    );

  const searchable =
    data.reminders.length > SEARCH_ABOVE || data.triggers.length > SEARCH_ABOVE;
  const needle = searchable ? query.trim().toLocaleLowerCase() : "";
  const reminders = data.reminders.filter((reminder) =>
    reminder.message.toLocaleLowerCase().includes(needle),
  );
  const triggers = data.triggers.filter((trigger) =>
    trigger.name.toLocaleLowerCase().includes(needle),
  );
  const shownReminders = clampPage(reminderPage, reminders.length, PAGE_SIZE);
  const shownTriggers = clampPage(triggerPage, triggers.length, PAGE_SIZE);

  return (
    <div
      ref={container}
      tabIndex={-1}
      className="flex min-w-0 flex-col gap-6 outline-none"
    >
      <p role="status" className="sr-only">
        {notice}
      </p>
      {schedule.isError ? (
        <InlineError
          message={t`The schedule could not be refreshed.`}
          onRetry={schedule.refetch}
          isRetrying={schedule.isFetching}
        />
      ) : null}
      {searchable ? (
        <ListSearch
          label={t`Search schedule`}
          value={query}
          onChange={(value) => {
            setQuery(value);
            setReminderPage(1);
            setTriggerPage(1);
          }}
        />
      ) : null}
      {data.reminders.length + data.triggers.length === 0 ? (
        <EmptyState title={t`Nothing scheduled.`} />
      ) : reminders.length + triggers.length === 0 ? (
        <EmptyState title={t`No matches.`} />
      ) : null}
      {reminders.length === 0 ? null : (
        <Section title={<Trans>Reminders</Trans>}>
          <ul className="divide-y">
            {pageOf(reminders, shownReminders).map((reminder) => (
              <li
                key={reminder.id}
                className="relative flex items-center gap-2 rounded-sm py-2.5 focus-within:bg-subtle hover:bg-subtle"
              >
                <div className="min-w-0 flex-1">
                  <div className="relative z-10 w-fit text-xs text-muted-foreground">
                    <RelativeTime date={reminder.dueAt} />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setNotice("");
                      setOpened(reminder);
                    }}
                    className="mt-0.5 block w-full text-start text-sm outline-none after:absolute after:inset-0 after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  >
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">
                      {reminder.message}
                    </span>
                  </button>
                </div>
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </li>
            ))}
          </ul>
          <Pager
            page={shownReminders}
            total={reminders.length}
            previous={t`Previous reminders`}
            next={t`Next reminders`}
            onPage={setReminderPage}
          />
        </Section>
      )}
      {triggers.length === 0 ? null : (
        <Section title={<Trans>Triggers</Trans>}>
          <ul className="divide-y">
            {pageOf(triggers, shownTriggers).map((trigger) => (
              <TriggerItem key={trigger.id} trigger={trigger} />
            ))}
          </ul>
          <Pager
            page={shownTriggers}
            total={triggers.length}
            previous={t`Previous triggers`}
            next={t`Next triggers`}
            onPage={setTriggerPage}
          />
        </Section>
      )}
      {opened === undefined ? null : (
        <ReminderDialog
          key={opened.id}
          reminder={opened}
          onClose={() => {
            setOpened(undefined);
          }}
          onCancelled={() => {
            setOpened(undefined);
            setNotice(t`Cancelled the reminder.`);
            requestAnimationFrame(() => {
              container.current?.focus();
            });
          }}
        />
      )}
    </div>
  );
}

function pageOf<T>(items: readonly T[], page: number): T[] {
  return items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
}

function TriggerItem({ trigger }: { trigger: TriggerDto }) {
  const recurrence = useRecurrenceLabel();
  const repeats =
    trigger.schedule === null ? undefined : recurrence(trigger.schedule);
  return (
    <li className="py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <Link
          to="/triggers/$triggerId"
          params={{ triggerId: trigger.id }}
          title={trigger.name}
          className="min-w-0 truncate rounded-sm text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {trigger.name}
        </Link>
        <span className="shrink-0 text-xs text-muted-foreground">
          {trigger.paused ? (
            <Trans>Paused</Trans>
          ) : trigger.nextRunAt === null ? (
            <Trans>Not scheduled</Trans>
          ) : (
            <RelativeTime date={trigger.nextRunAt} />
          )}
        </span>
      </div>
      <p
        className="mt-0.5 truncate text-xs text-muted-foreground"
        title={repeats}
      >
        {repeats}
      </p>
      {trigger.failing ? (
        <div className="mt-1.5">
          <StateIndicator state="failed">
            {trigger.lastRunStatus === "failed" ? (
              <Trans>Last run failed</Trans>
            ) : (
              <Trans>Failing</Trans>
            )}
          </StateIndicator>
        </div>
      ) : null}
    </li>
  );
}

function Pager({
  page,
  total,
  previous,
  next,
  onPage,
}: {
  page: number;
  total: number;
  previous: string;
  next: string;
  onPage: (page: number) => void;
}) {
  if (total <= PAGE_SIZE) return null;
  const first = (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);
  return (
    <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground tabular-nums">
      <span aria-live="polite">
        <Trans>
          {first}–{last} of {total}
        </Trans>
      </span>
      <span className="flex gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="pointer-coarse:size-11"
          aria-label={previous}
          aria-disabled={page === 1}
          onClick={() => {
            if (page > 1) onPage(page - 1);
          }}
        >
          <ChevronLeftIcon aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="pointer-coarse:size-11"
          aria-label={next}
          aria-disabled={last >= total}
          onClick={() => {
            if (last < total) onPage(page + 1);
          }}
        >
          <ChevronRightIcon aria-hidden />
        </Button>
      </span>
    </div>
  );
}
