import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { IntegrationList } from "./-integrations/IntegrationList";

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  component: IntegrationsPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Integrations`) }] }),
});

function IntegrationsPage() {
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const identities = useQuery(orpc.integrations.identities.queryOptions());

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle>
          <h2>
            <Trans>Integrations</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            An integration connects a scope to an outside service with one
            credential. Agents use the integration of their scope or the nearest
            scope above. An event from the service wakes the agent that owns its
            object, or else the default agent of the scope, and posts carry the
            slug of the sending agent.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent>
        {integrations.isPending || scopes.isPending || identities.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            <Trans>Loading integrations…</Trans>
          </p>
        ) : integrations.isError || scopes.isError || identities.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>
              The integrations could not be loaded. Reload the page.
            </Trans>
          </p>
        ) : (
          <IntegrationList
            integrations={integrations.data.integrations}
            scopes={scopes.data.scopes}
            identities={identities.data.identities}
          />
        )}
      </CardContent>
    </Card>
  );
}
