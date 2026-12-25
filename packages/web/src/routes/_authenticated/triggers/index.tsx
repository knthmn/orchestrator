import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import * as z from "zod";

import { useAgentLabels } from "@/components/agent/AgentName";
import { TableFooter } from "@/components/page/DataTable";
import {
  clampPage,
  listSearchSchema,
  nextListSort,
  readListSort,
  writeListSort,
} from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { Page, PageHeader } from "@/components/page/Page";
import { useStableOrder } from "@/components/page/useStableOrder";
import { Button, buttonVariants } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/searchable-select";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { DeleteTriggerDialog } from "./-trigger/DeleteTriggerDialog";
import { REFRESH_MS } from "./-trigger/refresh";
import {
  sortTriggers,
  TRIGGER_SORT_KEYS,
  TRIGGER_STATES,
  type TriggerStateName,
  triggerState,
} from "./-trigger/triggerOrder";
import { TriggersTable } from "./-trigger/TriggersTable";

const DEFAULT_STATES: TriggerStateName[] = ["active", "failing"];
const PAGE_SIZE = 20;
const rowId = (trigger: TriggerDto) => trigger.id;

export const Route = createFileRoute("/_authenticated/triggers/")({
  component: TriggersPage,
  validateSearch: listSearchSchema(TRIGGER_SORT_KEYS).extend({
    state: z.array(z.enum(TRIGGER_STATES)).optional().catch(undefined),
  }),
});

function TriggersPage() {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const list = useQuery({
    ...orpc.triggers.list.queryOptions(),
    refetchInterval: REFRESH_MS,
  });
  const { label } = useAgentLabels();
  const [deleting, setDeleting] = useState<TriggerDto>();
  const [notice, setNotice] = useState("");
  const newLinkRef = useRef<HTMLAnchorElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const stateLabels = {
    active: t`Active`,
    failing: t`Failing`,
    paused: t`Paused`,
    done: t`Done`,
  };
  const states = search.state ?? DEFAULT_STATES;
  const all = (list.data?.triggers ?? []).filter(
    (trigger) => trigger.kind === "schedule",
  );
  const needle = (search.q ?? "").trim().toLocaleLowerCase();
  const filtered = all.filter(
    (trigger) =>
      (states.length === 0 || states.includes(triggerState(trigger))) &&
      [trigger.name, ...trigger.targets.map((target) => label(target.agentId))]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle),
  );
  const sort = readListSort(search) ?? {
    key: "next" as const,
    direction: "asc" as const,
  };
  const ordered = useStableOrder({
    rows: filtered,
    getId: rowId,
    orderKey: JSON.stringify(search),
    sort: (rows) => sortTriggers(rows, sort),
  });
  const page = clampPage(search.page, filtered.length, PAGE_SIZE);

  const focusList = () => {
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        (tableRef.current ?? newLinkRef.current)?.focus();
    });
  };
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: orpc.triggers.key() });
  const pause = useMutation(
    orpc.triggers.pause.mutationOptions({
      onSuccess: ({ name }) => {
        toast.success(t`Paused ${name}.`);
      },
      onSettled: refresh,
    }),
  );
  const resume = useMutation(
    orpc.triggers.resume.mutationOptions({
      onSuccess: ({ name }) => {
        toast.success(t`Resumed ${name}.`);
      },
      onSettled: refresh,
    }),
  );
  const toggle = (trigger: TriggerDto, action: "pause" | "resume") => {
    pause.reset();
    resume.reset();
    (action === "pause" ? pause : resume).mutate(
      { triggerId: trigger.id },
      { onSettled: focusList },
    );
  };
  const failed = [pause, resume].find((mutation) => mutation.isError);
  const failedTrigger = all.find(
    (trigger) => trigger.id === failed?.variables?.triggerId,
  );
  const failedName = failedTrigger?.name;

  return (
    <Page className="max-w-7xl">
      <PageHeader
        title={<Trans>Triggers</Trans>}
        actions={
          <Link
            ref={newLinkRef}
            to="/triggers/new"
            className={buttonVariants()}
          >
            <PlusIcon aria-hidden />
            <Trans>New trigger</Trans>
          </Link>
        }
      />
      <p role="status" className="sr-only">
        {notice}
      </p>
      <ListToolbar>
        <ListSearch
          label={t`Search triggers`}
          value={search.q ?? ""}
          onChange={(q) => {
            void navigate({
              search: { ...search, q: q || undefined, page: undefined },
              replace: true,
            });
          }}
        />
        <MultiSelect
          search={false}
          label={t`State`}
          options={TRIGGER_STATES.map((value) => ({
            value,
            label: stateLabels[value],
          }))}
          value={states}
          onValueChange={(state) => {
            void navigate({ search: { ...search, state, page: undefined } });
          }}
        />
      </ListToolbar>
      {failedTrigger === undefined || failedTrigger.done ? null : (
        <InlineError
          message={
            failed === pause
              ? t`${failedName} could not be paused.`
              : t`${failedName} could not be resumed.`
          }
          onRetry={() => {
            toggle(failedTrigger, failed === pause ? "pause" : "resume");
          }}
        />
      )}
      {list.isError && list.data !== undefined ? (
        <InlineError
          message={t`The triggers could not be refreshed.`}
          onRetry={() => {
            void list.refetch();
          }}
          isRetrying={list.isFetching}
        />
      ) : null}
      {list.data === undefined ? (
        list.isError ? (
          <ErrorState
            message={t`The triggers could not be loaded.`}
            onRetry={() => {
              void list.refetch();
            }}
            isRetrying={list.isFetching}
          />
        ) : (
          <SkeletonRows variant="prose" label={t`Loading triggers`} />
        )
      ) : all.length === 0 ? (
        <EmptyState title={t`No triggers yet.`} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={t`No matching triggers.`}
          description={t`Change the search or the State filter to find a trigger.`}
          action={
            <Button
              variant="outline"
              onClick={() => {
                void navigate({ search: { state: [] } });
              }}
            >
              <Trans>Show all triggers</Trans>
            </Button>
          }
        />
      ) : (
        <>
          <TriggersTable
            triggers={ordered.rows.slice(
              (page - 1) * PAGE_SIZE,
              page * PAGE_SIZE,
            )}
            sort={sort}
            onSort={(key) => {
              void navigate({
                search: {
                  ...search,
                  ...writeListSort(nextListSort(sort, key)),
                  page: undefined,
                },
              });
            }}
            onToggle={toggle}
            onDelete={setDeleting}
            tableRef={tableRef}
          />
          <TableFooter
            page={page}
            pageSize={PAGE_SIZE}
            total={filtered.length}
            stale={ordered.stale}
            onResort={ordered.resort}
            tableRef={tableRef}
            onPage={(next) => {
              void navigate({ search: { ...search, page: next } });
            }}
          />
        </>
      )}
      {deleting === undefined ? null : (
        <DeleteTriggerDialog
          key={deleting.id}
          trigger={deleting}
          onClose={() => {
            setDeleting(undefined);
          }}
          onDeleted={async (name) => {
            await refresh();
            setDeleting(undefined);
            setNotice(t`Deleted the trigger ${name}.`);
            requestAnimationFrame(() => {
              newLinkRef.current?.focus();
            });
          }}
        />
      )}
    </Page>
  );
}
