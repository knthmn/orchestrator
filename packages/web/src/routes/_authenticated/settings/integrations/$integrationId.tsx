import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { routeCrumbs } from "@/components/page/Breadcrumbs";
import { Fact, Facts } from "@/components/page/Facts";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import {
  AccountConnectionFacts,
  AccountConnectionHeader,
} from "../-integrations/AccountConnection";
import { ConnectionAccess } from "../-integrations/ConnectionAccess";
import { ConnectionIdFact } from "../-integrations/ConnectionIdFact";
import { DeleteIntegrationDialog } from "../-integrations/DeleteIntegrationDialog";
import { EventAgentFact } from "../-integrations/EventAgent";
import { InboundMail } from "../-integrations/InboundMail";
import {
  IntegrationDetail,
  type IntegrationAction,
} from "../-integrations/IntegrationDetail";
import { IntegrationDialog } from "../-integrations/IntegrationDialog";
import { ObjectOwners } from "../-integrations/ObjectOwners";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/$integrationId",
)({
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
  const [action, setAction] = useState<IntegrationAction>();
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
  if (integration.account !== null)
    return (
      <div className="space-y-6">
        <AccountConnectionHeader
          integration={integration}
          account={integration.account}
          onUnlinked={() => void navigate({ to: "/settings/integrations" })}
        />
        {error}
        <AccountConnectionFacts
          integration={integration}
          account={integration.account}
          scopes={scopeList}
        />
        <InboundMail integration={integration} account={integration.account} />
        <ConnectionAccess
          integration={integration}
          agents={agentList}
          scopes={scopeList}
          editable={session.data?.user.id === integration.account.owner.id}
        />
        <ObjectOwners integrationId={integration.id} />
      </div>
    );
  return (
    <div className="space-y-6">
      <PageHeader
        title={integration.name}
        status={
          integration.credential?.valueSet ? undefined : (
            <StateIndicator state="attention">
              <Trans>Needs credential</Trans>
            </StateIndicator>
          )
        }
        actions={
          <Button
            onClick={() => {
              setAction("edit");
            }}
          >
            <Trans>Edit connection</Trans>
          </Button>
        }
      />
      {error}
      <Facts>
        <Fact label={<Trans>Auth mode</Trans>}>
          {integration.kind === "github" ? (
            integration.authMode === "github_app" ? (
              <Trans>GitHub App</Trans>
            ) : (
              <Trans>GitHub personal access token</Trans>
            )
          ) : integration.kind === "notion" ? (
            <Trans>Notion internal connection</Trans>
          ) : integration.kind === "gitlab" ? (
            <Trans>GitLab access token</Trans>
          ) : integration.kind === "plane" ? (
            <Trans>Plane personal access token</Trans>
          ) : (
            integration.kindName
          )}
        </Fact>
        <ConnectionIdFact id={integration.id} />
        <Fact label={<Trans>Event agent</Trans>}>
          <EventAgentFact integration={integration} scopes={scopeList} />
        </Fact>
      </Facts>
      <ConnectionAccess
        integration={integration}
        agents={agentList}
        scopes={scopeList}
      />
      <ObjectOwners integrationId={integration.id} />
      <IntegrationDetail integration={integration} onAction={setAction} />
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
          onDeleted={() => void navigate({ to: "/settings/integrations" })}
        />
      ) : null}
    </div>
  );
}
