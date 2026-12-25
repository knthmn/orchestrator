import { Trans, useLingui } from "@lingui/react/macro";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import { type Ref, useEffect, useId, useRef, useState } from "react";

import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  TRIGGER_HISTORY_PAGE_SIZE,
  type TriggerDto,
  type TriggerHistoryEntryDto,
  type TriggerRunDto,
  type TriggerRunStatus,
} from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { orpc } from "@/lib/orpc";

import { AgentLink } from "./AgentLinks";
import { REFRESH_MS } from "./refresh";
import { OutputBlock, RunDetails } from "./RunDetails";

type Filter = "all" | "failed" | "sent";

const RESULTS: Record<Filter, TriggerRunStatus[] | undefined> = {
  all: undefined,
  failed: ["failed"],
  sent: ["pending", "delivered"],
};

export function History({
  trigger,
  opensFailed = false,
  onTestRequest,
}: {
  trigger: TriggerDto;
  opensFailed?: boolean;
  onTestRequest?: ((request: { id: string; at: Date }) => void) | undefined;
}) {
  const { t } = useLingui();
  const [filter, setFilter] = useState<Filter>(opensFailed ? "failed" : "all");
  const failedButtonRef = useRef<HTMLButtonElement>(null);
  const hasFocusedFailed = useRef(!opensFailed);
  const [chosenPage, setPage] = useState(1);
  const results = RESULTS[filter];
  const query = useQuery({
    ...orpc.triggers.history.queryOptions({
      input: {
        triggerId: trigger.id,
        page: chosenPage,
        ...(results === undefined ? {} : { results }),
      },
    }),
    refetchInterval: REFRESH_MS,
    refetchOnMount: opensFailed ? "always" : true,
    placeholderData: keepPreviousData,
  });
  const isWebhook = trigger.kind === "webhook";
  const total = query.data?.total ?? 0;
  const page = clampPage(chosenPage, total, TRIGGER_HISTORY_PAGE_SIZE);
  if (query.isSuccess && !query.isPlaceholderData && page !== chosenPage)
    setPage(page);
  const entries = query.data?.entries ?? [];
  const firstFailed = trigger.failing
    ? entries.find((entry) => entry.run?.status === "failed")?.id
    : undefined;
  const isSettled = !query.isFetching;
  useEffect(() => {
    if (hasFocusedFailed.current || !isSettled) return;
    hasFocusedFailed.current = true;
    failedButtonRef.current?.focus();
  }, [isSettled]);
  const refetch = () => {
    void query.refetch();
  };
  return (
    <Section
      title={<Trans>History</Trans>}
      action={
        filter === "all" && total === 0 ? undefined : (
          <SegmentedControl<Filter>
            label={t`Filter history`}
            value={filter}
            options={[
              { value: "all", label: t`All` },
              { value: "failed", label: t`Failed` },
              { value: "sent", label: t`Sent messages` },
            ]}
            onChange={(next) => {
              hasFocusedFailed.current = true;
              setFilter(next);
              setPage(1);
            }}
          />
        )
      }
    >
      {query.isPending ? (
        <SkeletonRows label={t`Loading history`} />
      ) : query.isError && query.data === undefined ? (
        <ErrorState
          message={t`The history could not be loaded.`}
          onRetry={refetch}
          isRetrying={query.isFetching}
        />
      ) : entries.length === 0 ? (
        <EmptyState
          title={
            filter === "failed"
              ? t`Nothing failed.`
              : filter === "sent"
                ? t`No messages sent.`
                : isWebhook
                  ? t`No requests yet.`
                  : t`No runs yet.`
          }
          description={
            isWebhook && filter === "all"
              ? t`Give the address to the service that should call it.`
              : undefined
          }
        />
      ) : (
        <>
          {query.isError ? (
            <InlineError
              message={t`The history could not be refreshed.`}
              onRetry={refetch}
              isRetrying={query.isFetching}
            />
          ) : null}
          <ul className="divide-y border-y">
            {entries.map((entry) => (
              <Entry
                key={entry.id}
                entry={entry}
                isFirstFailed={entry.id === firstFailed}
                buttonRef={
                  entry.id === firstFailed ? failedButtonRef : undefined
                }
                onTestRequest={onTestRequest}
              />
            ))}
          </ul>
          {total <= TRIGGER_HISTORY_PAGE_SIZE ? null : (
            <TableFooter
              page={page}
              pageSize={TRIGGER_HISTORY_PAGE_SIZE}
              total={total}
              onPage={(next) => {
                hasFocusedFailed.current = true;
                setPage(next);
              }}
            />
          )}
        </>
      )}
    </Section>
  );
}

function Entry({
  entry,
  isFirstFailed,
  buttonRef,
  onTestRequest,
}: {
  entry: TriggerHistoryEntryDto;
  isFirstFailed: boolean;
  buttonRef: Ref<HTMLButtonElement> | undefined;
  onTestRequest?: ((request: { id: string; at: Date }) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const [chosenOpen, setOpen] = useState<boolean>();
  const open = chosenOpen ?? isFirstFailed;
  const { run, request } = entry;
  const id = useId();
  const finishedAt = run?.finishedAt ?? null;
  const duration =
    run === null || finishedAt === null
      ? null
      : new Intl.NumberFormat(i18n.locale, {
          style: "unit",
          unit: "millisecond",
          unitDisplay: "short",
        }).format(Math.max(0, finishedAt.getTime() - run.startedAt.getTime()));
  return (
    <li>
      <div className="relative grid grid-cols-[1rem_minmax(0,1fr)_4.5rem] items-center gap-x-3 py-2.5 text-sm hover:bg-subtle sm:grid-cols-[1rem_minmax(0,1fr)_5rem_4.5rem]">
        <button
          ref={buttonRef}
          id={`${id}-button`}
          type="button"
          aria-expanded={open}
          aria-label={t`Show details`}
          aria-labelledby={`${id}-button ${id}-outcome ${id}-time`}
          className="rounded-sm outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            setOpen(!open);
          }}
        >
          <ChevronRightIcon
            aria-hidden
            className={
              open ? "size-4 rotate-90 text-faint" : "size-4 text-faint"
            }
          />
        </button>
        <span id={`${id}-outcome`} className="flex min-w-0 items-center gap-2">
          <Outcome run={run} />
        </span>
        <span
          id={`${id}-time`}
          className="relative z-10 text-end text-muted-foreground"
        >
          <RelativeTime date={entry.at} />
        </span>
        <span className="text-end text-xs text-muted-foreground tabular-nums max-sm:hidden">
          {duration}
        </span>
        {run?.error == null || open ? null : (
          <span className="col-start-2 -col-end-1 mt-1 truncate text-xs text-failed">
            {run.error.split("\n")[0]}
          </span>
        )}
      </div>
      {open ? (
        <div className="space-y-4 pt-1 pb-5 sm:ps-7">
          {request === null ? null : (
            <div className="space-y-1 text-sm">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs text-muted-foreground">
                  <Trans>Request</Trans>
                </h3>
                {onTestRequest === undefined ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      onTestRequest({ id: request.id, at: entry.at });
                    }}
                  >
                    <Trans>Test with this request</Trans>
                  </Button>
                )}
              </div>
              <OutputBlock>
                {[
                  [request.method, request.query]
                    .filter((part) => part !== "")
                    .join(" "),
                  ...request.headers.map(
                    ([name, value]) => `${name}: ${value}`,
                  ),
                  "",
                  request.bodyText,
                ].join("\n")}
              </OutputBlock>
              {request.bodyCut ? (
                <p className="text-xs text-muted-foreground">
                  <Trans>The body is cut at 20,000 characters.</Trans>
                </p>
              ) : null}
            </div>
          )}
          {run === null ? (
            <p className="text-sm">
              <Trans>The handler has not run on this request.</Trans>
            </p>
          ) : (
            <RunDetails
              messages={run.messages}
              newState={run.newState}
              error={run.error}
              log={run.log}
              response={run.response}
            />
          )}
        </div>
      ) : null}
    </li>
  );
}

function Outcome({ run }: { run: TriggerRunDto | null }) {
  const label = useRunStatusLabel();
  if (run?.status === "failed")
    return <StateIndicator state="failed">{label("failed")}</StateIndicator>;
  if (run?.status === "pending")
    return <StateIndicator state="working">{label("pending")}</StateIndicator>;
  const agentIds = [
    ...new Set(run?.messages.flatMap((message) => message.agentId ?? []) ?? []),
  ];
  const [first, second] = agentIds;
  if (run?.status === "delivered" && first !== undefined) {
    const rest = agentIds.length - 1;
    const link = (
      <span className="relative z-10">
        <AgentLink agentId={first} />
      </span>
    );
    return (
      <span className="min-w-0 break-words">
        {second === undefined ? (
          <Trans>Delivered to {link}</Trans>
        ) : rest === 1 ? (
          <Trans>
            Delivered to {link},{" "}
            <span className="relative z-10">
              <AgentLink agentId={second} />
            </span>
          </Trans>
        ) : (
          <Trans>
            Delivered to {link} and {rest} more
          </Trans>
        )}
      </span>
    );
  }
  const status = run?.response?.status;
  return (
    <span className="text-muted-foreground">
      {run?.status === "empty" && status !== undefined ? (
        <Trans>No messages, answered {status}</Trans>
      ) : (
        label(run?.status ?? null)
      )}
    </span>
  );
}
