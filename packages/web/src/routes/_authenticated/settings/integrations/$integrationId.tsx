import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import type { BreadcrumbRendererProps } from "@/components/page/Breadcrumbs";
import { Fact, Facts } from "@/components/page/Facts";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageBackLink, PageHeader } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { DeleteIntegrationDialog } from "../-integrations/DeleteIntegrationDialog";
import {
  IntegrationDetail,
  type IntegrationAction,
} from "../-integrations/IntegrationDetail";
import { IntegrationDialog } from "../-integrations/IntegrationDialog";
import { ScopeAccess } from "../-integrations/ScopeAccess";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/$integrationId",
)({
  component: ConnectionPage,
  staticData: { Breadcrumb: ConnectionBreadcrumb },
  head: () => ({ meta: [{ title: getI18n()._(msg`Connection details`) }] }),
});

function ConnectionBreadcrumb({ render }: BreadcrumbRendererProps): ReactNode {
  const { integrationId } = Route.useParams();
  const connections = useQuery(orpc.integrations.list.queryOptions());
  return render({
    label: connections.data?.integrations.find(
      (row) => row.id === integrationId,
    )?.name ?? <Trans>Connection</Trans>,
  });
}

function ConnectionPage() {
  const { integrationId } = Route.useParams();
  const { t } = useLingui();
  const navigate = Route.useNavigate();
  const [action, setAction] = useState<IntegrationAction>();
  const connections = useQuery(orpc.integrations.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const kinds = useQuery(orpc.integrations.kinds.queryOptions());
  const queries = [connections, scopes, kinds];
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
  const back = (
    <PageBackLink to="/settings/integrations">
      <Trans>Integrations</Trans>
    </PageBackLink>
  );
  if (!connections.data || !scopes.data || !kinds.data)
    return error ?? <SkeletonRows label={t`Loading connection…`} />;
  const integration = connections.data.integrations.find(
    (row) => row.id === integrationId,
  );
  if (!integration)
    return (
      <>
        <PageHeader above={back} title={<Trans>Connection not found</Trans>} />
        {error}
      </>
    );
  const owner = scopes.data.scopes.find(
    (scope) => scope.id === integration.scopeId,
  );
  const close = () => {
    setAction(undefined);
  };
  return (
    <div className="space-y-6">
      <PageHeader
        above={back}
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
          ) : (
            integration.kindName
          )}
        </Fact>
        <Fact label={<Trans>Owner scope</Trans>}>
          <ScopeLink scope={owner} />
        </Fact>
      </Facts>
      <ScopeAccess
        key={integration.id}
        integration={integration}
        integrations={connections.data.integrations}
        scopes={scopes.data.scopes}
      />
      <IntegrationDetail integration={integration} onAction={setAction} />
      {action === "edit" ? (
        <IntegrationDialog
          integration={integration}
          scopes={scopes.data.scopes}
          kinds={kinds.data.kinds}
          onSaved={close}
          onClose={close}
        />
      ) : null}
      {action === "delete" ? (
        <DeleteIntegrationDialog
          integration={integration}
          scopeName={owner?.name ?? ""}
          onClose={close}
          onDeleted={() => void navigate({ to: "/settings/integrations" })}
        />
      ) : null}
    </div>
  );
}
