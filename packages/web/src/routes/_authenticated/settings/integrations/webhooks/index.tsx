import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useRef } from "react";
import * as z from "zod";

import { useAgentLabels } from "@/components/agent/AgentName";
import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { useStableOrder } from "@/components/page/useStableOrder";
import { Button, buttonVariants } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/searchable-select";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { IntegrationTabs } from "../../-integrations/IntegrationTabs";
import { WebhookList } from "../../-integrations/WebhookList";
import {
  customWebhooks,
  sortWebhooks,
  WEBHOOK_STATES,
  webhookStates,
} from "../../-integrations/webhookState";
import { REFRESH_MS } from "../../../triggers/-trigger/refresh";

const PAGE_SIZE = 20;
const rowId = (webhook: TriggerDto) => webhook.id;

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks/",
)({
  validateSearch: z.object({
    q: z.string().optional().catch(undefined),
    state: z.array(z.enum(WEBHOOK_STATES)).optional().catch(undefined),
    page: z.coerce.number().int().positive().optional().catch(undefined),
  }),
  component: WebhooksPage,
});

function WebhooksPage() {
  const { t } = useLingui();
  const list = useQuery({
    ...orpc.triggers.list.queryOptions(),
    refetchInterval: REFRESH_MS,
  });
  const { label } = useAgentLabels();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const tableRef = useRef<HTMLTableElement>(null);
  const stateLabels = {
    failing: t`Failing`,
    "key-missing": t`Key missing`,
    paused: t`Paused`,
  };
  const states = search.state ?? [];
  const all = customWebhooks(list.data?.triggers ?? []);
  const needle = (search.q ?? "").trim().toLocaleLowerCase();
  const matches = all.filter(
    (webhook) =>
      (states.length === 0 ||
        webhookStates(webhook).some((state) => states.includes(state))) &&
      [webhook.name, ...webhook.targets.map((target) => label(target.agentId))]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle),
  );
  const ordered = useStableOrder({
    rows: matches,
    getId: rowId,
    orderKey: JSON.stringify([needle, states]),
    sort: sortWebhooks,
  });
  const page = clampPage(search.page, matches.length, PAGE_SIZE);
  return (
    <>
      <PageHeader
        title={<Trans>Integrations</Trans>}
        actions={
          <Link
            to="/settings/integrations/webhooks/new"
            className={buttonVariants()}
          >
            <PlusIcon aria-hidden />
            <Trans>New webhook</Trans>
          </Link>
        }
      />
      <IntegrationTabs />
      {list.isError && list.data !== undefined ? (
        <InlineError
          message={t`The webhooks could not be refreshed.`}
          onRetry={() => {
            void list.refetch();
          }}
          isRetrying={list.isFetching}
        />
      ) : null}
      {list.data === undefined ? (
        list.isError ? (
          <ErrorState
            message={t`The webhooks could not be loaded.`}
            onRetry={() => {
              void list.refetch();
            }}
            isRetrying={list.isFetching}
          />
        ) : (
          <SkeletonRows variant="table" label={t`Loading webhooks`} />
        )
      ) : all.length === 0 ? (
        <EmptyState
          title={t`No custom webhooks yet.`}
          description={t`Create one to let an outside service wake agents. The webhooks of a connection are on its own page.`}
        />
      ) : (
        <div className="space-y-3">
          <ListToolbar className="max-sm:[&>search]:basis-full">
            <ListSearch
              label={t`Search webhooks or agents`}
              placeholder={t`Search webhooks or agents`}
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
              options={WEBHOOK_STATES.map((value) => ({
                value,
                label: stateLabels[value],
              }))}
              value={states}
              onValueChange={(values) => {
                void navigate({
                  search: {
                    ...search,
                    state: values.length === 0 ? undefined : values,
                    page: undefined,
                  },
                });
              }}
            />
          </ListToolbar>
          {matches.length === 0 ? (
            <EmptyState
              title={t`No matching webhooks.`}
              description={t`Change the search or the State filter to find a webhook.`}
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigate({ search: {} });
                  }}
                >
                  <Trans>Show all webhooks</Trans>
                </Button>
              }
            />
          ) : (
            <>
              <WebhookList
                webhooks={ordered.rows.slice(
                  (page - 1) * PAGE_SIZE,
                  page * PAGE_SIZE,
                )}
                tableRef={tableRef}
              />
              <TableFooter
                page={page}
                pageSize={PAGE_SIZE}
                total={matches.length}
                stale={ordered.stale}
                onResort={ordered.resort}
                tableRef={tableRef}
                onPage={(next) => {
                  void navigate({ search: { ...search, page: next } });
                }}
              />
            </>
          )}
        </div>
      )}
    </>
  );
}
