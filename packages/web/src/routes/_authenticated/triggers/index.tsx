import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import * as z from "zod";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import {
  DataTable,
  PrimaryCell,
  TableFooter,
  type DataColumn,
} from "@/components/page/DataTable";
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
import { RelatedRecordsSummary } from "@/components/page/RelatedRecordsSummary";
import { useStableOrder } from "@/components/page/useStableOrder";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import { MultiSelect } from "@/components/ui/searchable-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { orpc } from "@/lib/orpc";
import { browserTimeZone, describeSchedule } from "@/lib/triggerSchedule";

import { DeleteTriggerDialog } from "./-trigger/DeleteTriggerDialog";
import { REFRESH_MS } from "./-trigger/refresh";
import {
  CopyAddress,
  TriggerState,
  TriggerToggle,
} from "./-trigger/TriggerControls";

const SORT_KEYS = ["next", "name", "last"] as const;
const STATES = ["active", "paused", "failing", "done"] as const;
const OWNERS = ["people", "agents"] as const;
type SortKey = (typeof SORT_KEYS)[number];
const PAGE_SIZE = 20;
const rowId = (trigger: TriggerDto) => trigger.id;

export const Route = createFileRoute("/_authenticated/triggers/")({
  component: TriggersPage,
  validateSearch: listSearchSchema(SORT_KEYS).extend({
    owner: z.array(z.enum(OWNERS)).optional().catch(undefined),
    state: z.array(z.enum(STATES)).optional().catch(undefined),
  }),
});

function TriggersPage() {
  const { t, i18n } = useLingui();
  const list = useQuery({
    ...orpc.triggers.list.queryOptions(),
    refetchInterval: REFRESH_MS,
  });
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const [deleting, setDeleting] = useState<TriggerDto>();
  const [notice, setNotice] = useState("");
  const newLinkRef = useRef<HTMLAnchorElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const scopeList = scopes.data?.scopes ?? [];
  const agentList = agents.data?.agents ?? [];
  const all = list.data?.triggers ?? [];
  const statusLabel = useRunStatusLabel();
  const labels = {
    active: t`Active`,
    paused: t`Paused`,
    failing: t`Failing`,
    done: t`Done`,
  };
  const stateOf = (trigger: TriggerDto) =>
    trigger.failing
      ? "failing"
      : trigger.paused
        ? "paused"
        : trigger.done
          ? "done"
          : "active";
  const filtered = all.filter((trigger) => {
    if (
      (search.owner?.length ?? 0) > 0 &&
      !search.owner?.includes(trigger.owner === null ? "people" : "agents")
    )
      return false;
    if (
      (search.state?.length ?? 0) > 0 &&
      !search.state?.includes(stateOf(trigger))
    )
      return false;
    const haystack = [
      trigger.name,
      trigger.webhook?.purpose ?? "",
      ...trigger.targets.map((target) => target.name),
      trigger.owner?.name ?? "",
    ]
      .join(" ")
      .toLocaleLowerCase();
    return haystack.includes((search.q ?? "").trim().toLocaleLowerCase());
  });
  const sort = readListSort(search) ?? {
    key: "next" as const,
    direction: "asc" as const,
  };
  const ordered = useStableOrder({
    rows: filtered,
    getId: rowId,
    orderKey: JSON.stringify(search),
    sort: (rows) =>
      rows.toSorted((a, b) => {
        let result: number;
        if (sort.key === "name") result = a.name.localeCompare(b.name);
        else {
          const av =
            sort.key === "next" ? (a.paused ? null : a.nextRunAt) : a.lastRunAt;
          const bv =
            sort.key === "next" ? (b.paused ? null : b.nextRunAt) : b.lastRunAt;
          if (av === null || bv === null)
            return av === bv
              ? a.name.localeCompare(b.name)
              : av === null
                ? 1
                : -1;
          result = av.getTime() - bv.getTime();
        }
        return (
          (sort.direction === "asc" ? result : -result) ||
          a.name.localeCompare(b.name)
        );
      }),
  });
  const page = clampPage(search.page, filtered.length, PAGE_SIZE);
  const columns: DataColumn<TriggerDto, SortKey>[] = [
    {
      id: "name",
      header: t`Name`,
      sortKey: "name",
      keepOnMobile: true,
      cell: (trigger) => (
        <div className="space-y-1">
          <PrimaryCell
            name={trigger.name}
            link={{
              to: "/triggers/$triggerId",
              params: { triggerId: trigger.id },
            }}
            secondary={
              trigger.kind === "webhook"
                ? trigger.webhook?.purpose || t`Webhook`
                : trigger.schedule === null
                  ? t`Webhook`
                  : describeSchedule(trigger.schedule, {
                      locale: i18n.locale,
                      timeZone: browserTimeZone(),
                    })
            }
          />
          {trigger.webhook === null ? null : (
            <CopyAddress url={trigger.webhook.url} showAddress={false} />
          )}
        </div>
      ),
    },
    {
      id: "owner",
      visibleFrom: "xl",
      className: "w-32",
      header: t`Belongs to`,
      cell: (trigger) =>
        trigger.owner === null ? (
          <span className="text-muted-foreground">
            <Trans>People</Trans>
          </span>
        ) : (
          <OwnerLink
            owner={trigger.owner}
            agents={agentList}
            scopes={scopeList}
          />
        ),
    },
    {
      id: "targets",
      visibleFrom: "xl",
      className: "w-32",
      header: t`Wakes`,
      cell: (trigger) => (
        <RelatedRecordsSummary
          title={t`Agents woken by this trigger`}
          maxVisible={1}
          items={trigger.targets.map((target) => ({
            id: target.agentId,
            label: target.name,
            link: {
              to: "/agents/$agentId",
              params: { agentId: target.agentId },
            },
          }))}
        />
      ),
    },
    {
      id: "next",
      visibleFrom: "lg",
      className: "w-28",
      header: t`Next run`,
      sortKey: "next",
      cell: (trigger) =>
        trigger.nextRunAt === null || trigger.paused || trigger.done ? (
          <span className="text-muted-foreground">
            {trigger.kind === "webhook" ? t`On request` : t`Not scheduled`}
          </span>
        ) : (
          <RelativeTime date={trigger.nextRunAt} />
        ),
    },
    {
      id: "last",
      visibleFrom: "lg",
      className: "w-28",
      header: t`Last run`,
      sortKey: "last",
      cell: (trigger) => (
        <div className="space-y-1">
          {trigger.lastRunAt === null ? (
            <span className="text-muted-foreground">
              <Trans>Never</Trans>
            </span>
          ) : (
            <>
              <RelativeTime date={trigger.lastRunAt} />
              <p className="text-xs text-muted-foreground">
                {statusLabel(trigger.lastRunStatus)}
              </p>
            </>
          )}
        </div>
      ),
    },
    {
      id: "state",
      className: "w-48",
      header: t`State`,
      keepOnMobile: true,
      cell: (trigger) => (
        <div className="max-w-60 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <TriggerState trigger={trigger} />
            <TriggerToggle trigger={trigger} />
          </div>
          {trigger.failing && trigger.lastRunError !== null ? (
            <p className="line-clamp-2 text-xs break-words text-failed">
              {trigger.lastRunError}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "actions",
      visibleFrom: "lg",
      className: "w-12",
      header: (
        <span className="sr-only">
          <Trans>Actions</Trans>
        </span>
      ),
      cell: (trigger) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Trigger actions`}
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setDeleting(trigger);
              }}
            >
              <Trans>Delete trigger</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
  const create = (
    <Link ref={newLinkRef} to="/triggers/new" className={buttonVariants()}>
      <PlusIcon aria-hidden />
      <Trans>New trigger</Trans>
    </Link>
  );
  return (
    <Page className="max-w-7xl">
      <PageHeader
        title={<Trans>Triggers</Trans>}
        count={all.length}
        actions={create}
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
          label={t`Belongs to`}
          options={[
            { value: "people" as const, label: t`People` },
            { value: "agents" as const, label: t`Agents` },
          ]}
          value={search.owner ?? []}
          onValueChange={(owner) => {
            void navigate({
              search: {
                ...search,
                owner: owner.length === 0 ? undefined : owner,
                page: undefined,
              },
            });
          }}
        />
        <MultiSelect
          search={false}
          label={t`State`}
          options={STATES.map((value) => ({ value, label: labels[value] }))}
          value={search.state ?? []}
          onValueChange={(state) => {
            void navigate({
              search: {
                ...search,
                state: state.length === 0 ? undefined : state,
                page: undefined,
              },
            });
          }}
        />
      </ListToolbar>
      {(list.isError || scopes.isError) &&
      list.data !== undefined &&
      scopes.data !== undefined ? (
        <InlineError
          message={t`The triggers could not be refreshed.`}
          onRetry={() => {
            void list.refetch();
            void scopes.refetch();
          }}
          isRetrying={list.isFetching || scopes.isFetching}
        />
      ) : null}
      {(list.isError && list.data === undefined) ||
      (scopes.isError && scopes.data === undefined) ? (
        <ErrorState
          message={t`The triggers could not be loaded.`}
          onRetry={() => {
            void list.refetch();
            void scopes.refetch();
          }}
          isRetrying={list.isFetching || scopes.isFetching}
        />
      ) : list.isPending || scopes.isPending ? (
        <SkeletonRows variant="table" label={t`Loading triggers`} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={
            all.length === 0 ? t`No triggers yet` : t`No matching triggers`
          }
          description={
            all.length === 0
              ? t`Create a schedule or webhook to wake agents.`
              : t`Change the search or filters to find a trigger.`
          }
          action={
            all.length > 0 ? (
              <Button
                variant="outline"
                onClick={() => {
                  void navigate({ search: {} });
                }}
              >
                <Trans>Clear filters</Trans>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <DataTable
            caption={t`Triggers`}
            columns={columns}
            rows={ordered.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
            getRowId={rowId}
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
            focusRef={tableRef}
          />
          <TableFooter
            page={page}
            pageSize={PAGE_SIZE}
            total={filtered.length}
            stale={ordered.stale}
            onResort={ordered.resort}
            tableRef={tableRef}
            onPage={(page) => {
              void navigate({ search: { ...search, page } });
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
          onDeleted={(name) => {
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

function OwnerLink({
  owner,
  agents,
  scopes,
}: {
  owner: NonNullable<TriggerDto["owner"]>;
  agents: Pick<AgentDto, "id" | "kind" | "scopeId">[];
  scopes: Pick<ScopeDto, "id" | "color">[];
}) {
  const agent = agents.find((item) => item.id === owner.agentId);
  const color = scopes.find((scope) => scope.id === agent?.scopeId)?.color;
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId: owner.agentId }}
      className="flex min-w-0 items-center gap-2 underline-offset-4 hover:underline"
    >
      <AgentAvatar kind={agent?.kind} color={color} size={20} />
      <span className="truncate">{owner.name}</span>
    </Link>
  );
}
