import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Fact, Facts } from "@/components/page/Facts";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type {
  TriggerRunCursor,
  TriggerRunDto,
} from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { orpc } from "@/lib/orpc";

import { REFRESH_MS } from "./refresh";
import { RunDetails } from "./RunDetails";

export function Runs({ triggerId }: { triggerId: string }) {
  const { t } = useLingui();
  const runs = useInfiniteQuery({
    ...orpc.triggers.runs.infiniteOptions({
      input: (before: TriggerRunCursor | undefined) => ({
        triggerId,
        limit: 20,
        ...(before === undefined ? {} : { before }),
      }),
      initialPageParam: undefined,
      getNextPageParam: (page) => page.nextCursor ?? undefined,
    }),
    refetchInterval: REFRESH_MS,
  });
  const list = runs.data?.pages.flatMap((page) => page.runs) ?? [];
  const firstFailed = list.find((run) => run.status === "failed")?.id;
  return (
    <Section title={<Trans>Runs</Trans>} count={list.length}>
      {runs.isPending ? (
        <SkeletonRows label={t`Loading runs`} />
      ) : runs.isError && list.length === 0 ? (
        <ErrorState
          message={t`The runs could not be loaded.`}
          onRetry={() => {
            void runs.refetch();
          }}
          isRetrying={runs.isFetching}
        />
      ) : list.length === 0 ? (
        <EmptyState
          title={t`No runs yet`}
          description={t`Runs appear after the trigger fires.`}
        />
      ) : (
        <ul className="divide-y border-y">
          {list.map((run) => (
            <RunItem
              key={run.id}
              run={run}
              initiallyOpen={run.id === firstFailed}
            />
          ))}
        </ul>
      )}
      {runs.isError && list.length > 0 ? (
        <ErrorState
          message={t`The runs could not be loaded.`}
          onRetry={() => {
            if (runs.isFetchNextPageError) void runs.fetchNextPage();
            else void runs.refetch();
          }}
          isRetrying={runs.isFetching}
        />
      ) : null}
      {runs.hasNextPage ? (
        <div className="mt-3">
          <Button
            variant="ghost"
            isPending={runs.isFetchingNextPage}
            disabled={runs.isFetching && !runs.isFetchingNextPage}
            onClick={() => {
              if (!runs.isFetching) void runs.fetchNextPage();
            }}
          >
            <Trans>Load older runs</Trans>
          </Button>
        </div>
      ) : null}
    </Section>
  );
}

function RunItem({
  run,
  initiallyOpen,
}: {
  run: TriggerRunDto;
  initiallyOpen: boolean;
}) {
  const { t, i18n } = useLingui();
  const statusLabel = useRunStatusLabel();
  const [chosenOpen, setOpen] = useState<boolean>();
  const open = chosenOpen ?? initiallyOpen;
  const ms =
    run.finishedAt === null
      ? null
      : Math.max(0, run.finishedAt.getTime() - run.startedAt.getTime());
  const duration =
    ms === null
      ? t`In progress`
      : new Intl.NumberFormat(i18n.locale, {
          style: "unit",
          unit: "millisecond",
          unitDisplay: "short",
        }).format(ms);
  return (
    <li className="py-3">
      <details
        open={open}
        onToggle={(event) => {
          setOpen(event.currentTarget.open);
        }}
      >
        <summary className="cursor-pointer rounded-sm text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="inline-flex flex-wrap items-center gap-x-6 gap-y-2 align-middle">
            <StateIndicator
              state={
                run.status === "failed"
                  ? "failed"
                  : run.status === "pending"
                    ? "working"
                    : "quiet"
              }
            >
              {statusLabel(run.status)}
            </StateIndicator>
            <RelativeTime date={run.startedAt} />
            <span className="text-xs text-muted-foreground tabular-nums">
              {duration}
            </span>
          </span>
          {run.error === null ? null : (
            <span className="mt-1 block break-words text-failed">
              {run.error.length > 160
                ? `${run.error.slice(0, 160)}…`
                : run.error}
            </span>
          )}
        </summary>
        <div className="space-y-4 pt-4">
          <Facts>
            <Fact label={<Trans>Messages</Trans>}>
              <Plural
                value={run.messages.length}
                one="# message"
                other="# messages"
              />
            </Fact>
            <Fact label={<Trans>Duration</Trans>}>{duration}</Fact>
          </Facts>
          <RunDetails
            messages={run.messages}
            newState={run.newState}
            error={run.error}
            log={run.log}
            response={run.response}
          />
        </div>
      </details>
    </li>
  );
}
