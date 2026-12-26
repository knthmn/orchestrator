import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { routeCrumbs } from "@/components/page/Breadcrumbs";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { AccountConnectionHeader } from "../-integrations/AccountConnection";
import { ConnectionAccess } from "../-integrations/ConnectionAccess";
import { connectionAttention } from "../-integrations/connectionAttention";
import { ConnectionConfiguration } from "../-integrations/ConnectionConfiguration";
import {
  ConnectionEvents,
  eventSearchSchema,
} from "../-integrations/ConnectionEvents";
import { ConnectionOverview } from "../-integrations/ConnectionOverview";
import { ConnectionRouting } from "../-integrations/ConnectionRouting";
import {
  type ConnectionAction,
  type ConnectionTab,
  connectionTabs,
  connectionTabSchema,
} from "../-integrations/connectionTabs";
import { DeleteIntegrationDialog } from "../-integrations/DeleteIntegrationDialog";
import { IntegrationDialog } from "../-integrations/IntegrationDialog";
import { ResetSigningSecretDialog } from "../-integrations/ResetSigningSecretDialog";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/$integrationId",
)({
  validateSearch: eventSearchSchema.extend({
    tab: connectionTabSchema.optional().catch(undefined),
  }),
  component: ConnectionPage,
  staticData: {
    crumbs: routeCrumbs({
      query: () => orpc.integrations.list.queryOptions(),
      crumbs: ({ i18n, data, params }) => {
        const fallback = i18n._(msg`Connection`);
        return [
          {
            label:
              data === undefined
                ? undefined
                : (data.integrations.find(
                    (row) => row.id === params["integrationId"],
                  )?.name ?? fallback),
            fallback,
          },
        ];
      },
    }),
  },
});

function ConnectionPage() {
  const { integrationId } = Route.useParams();
  const { t } = useLingui();
  const navigate = Route.useNavigate();
  const session = authClient.useSession();
  const [action, setAction] = useState<ConnectionAction>();
  const search = Route.useSearch();
  const tabList = useRef<HTMLDivElement>(null);
  const connections = useQuery(orpc.integrations.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const kinds = useQuery(orpc.integrations.kinds.queryOptions());
  const queries = [connections, scopes, agents, kinds];
  const failed = queries.filter((query) => query.isError);
  const ReadError = failed.some((query) => query.data === undefined)
    ? ErrorState
    : InlineError;
  const error =
    failed.length === 0 ? null : (
      <ReadError
        message={<Trans>Connection details could not be loaded.</Trans>}
        onRetry={() => {
          for (const query of failed) void query.refetch();
        }}
        isRetrying={failed.some((query) => query.isFetching)}
      />
    );
  if (!connections.data || !scopes.data || !agents.data || !kinds.data)
    return error ?? <SkeletonRows label={t`Loading connection…`} />;
  const integration = connections.data.integrations.find(
    (row) => row.id === integrationId,
  );
  if (!integration)
    return (
      <>
        <PageHeader title={<Trans>Connection not found</Trans>} />
        {error}
      </>
    );
  const scopeList = scopes.data.scopes;
  const agentList = agents.data.agents;
  const close = () => {
    setAction(undefined);
  };
  const focusTab = () => {
    tabList.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.focus();
  };
  const { account } = integration;
  const editable =
    account === null || session.data?.user.id === account.owner.id;
  const tabs = connectionTabs(integration);
  const tab =
    search.tab !== undefined && tabs.includes(search.tab)
      ? search.tab
      : "overview";
  const tabLabels: Record<ConnectionTab, string> = {
    overview: t`Overview`,
    access: t`Access`,
    routing: t`Routing`,
    events: t`Events`,
    configuration: t`Configuration`,
  };
  const toList = () => void navigate({ to: "/settings/integrations" });
  return (
    <div className="space-y-6">
      {account === null ? (
        <PageHeader
          title={integration.name}
          actions={
            <Button
              variant="outline"
              onClick={() => {
                setAction("edit");
              }}
            >
              <Trans>Edit connection</Trans>
            </Button>
          }
          menu={
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setAction("delete");
              }}
            >
              <Trans>Delete</Trans>
            </DropdownMenuItem>
          }
        />
      ) : (
        <AccountConnectionHeader
          integration={integration}
          account={account}
          onUnlinked={toList}
        />
      )}
      {error}
      <Tabs
        className="gap-6"
        value={tab}
        onValueChange={(value: ConnectionTab) => {
          void navigate({
            search: { tab: value === "overview" ? undefined : value },
            resetScroll: false,
          });
        }}
      >
        <TabsList
          ref={tabList}
          aria-label={t`Connection`}
          className="overflow-x-auto"
        >
          {tabs.map((value) => (
            <TabsTab key={value} value={value} className="shrink-0">
              {tabLabels[value]}
              {value === "overview" &&
              connectionAttention(integration).length > 0 ? (
                <span className="size-2 rounded-full bg-attention">
                  <span className="sr-only">{t`Needs attention`}</span>
                </span>
              ) : null}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="overview">
          <ConnectionOverview
            integration={integration}
            editable={editable}
            onAction={setAction}
            onFocusLost={focusTab}
          />
        </TabsPanel>
        <TabsPanel value="access" className="gap-6">
          <ConnectionAccess
            integration={integration}
            agents={agentList}
            scopes={scopeList}
            editable={editable}
          />
        </TabsPanel>
        <TabsPanel value="routing">
          <ConnectionRouting
            integration={integration}
            scopes={scopeList}
            editable={editable}
          />
        </TabsPanel>
        <TabsPanel value="events">
          <ConnectionEvents
            key={integration.id}
            integration={integration}
            search={search}
            onSearch={(next) => {
              void navigate({
                search: { ...next, tab: "events" },
                replace: true,
                resetScroll: false,
              });
            }}
          />
        </TabsPanel>
        <TabsPanel value="configuration">
          <ConnectionConfiguration
            integration={integration}
            onAction={setAction}
          />
        </TabsPanel>
      </Tabs>
      {action === "edit" ? (
        <IntegrationDialog
          integration={integration}
          kinds={kinds.data.kinds}
          onSaved={close}
          onClose={close}
        />
      ) : null}
      {action === "delete" ? (
        <DeleteIntegrationDialog
          integration={integration}
          onClose={close}
          onDeleted={toList}
        />
      ) : null}
      {action === "reset-signing-secret" ? (
        <ResetSigningSecretDialog
          integration={integration}
          onClose={close}
          onReset={() => {
            close();
            requestAnimationFrame(focusTab);
          }}
        />
      ) : null}
    </div>
  );
}
