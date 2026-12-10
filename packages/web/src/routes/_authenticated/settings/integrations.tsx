import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import * as z from "zod";

import { ScopeFilter } from "@/components/scope/ScopeFilter";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { IntegrationDto } from "@/definitions/integration.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { DeleteIntegrationDialog } from "./-integrations/DeleteIntegrationDialog";
import { IntegrationDialog } from "./-integrations/IntegrationDialog";
import {
  type IntegrationAction,
  IntegrationList,
} from "./-integrations/IntegrationList";

type OpenDialog =
  | { kind: "new" }
  | { kind: IntegrationAction; integration: IntegrationDto }
  | undefined;

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  component: IntegrationsPage,
  validateSearch: z.object({ scope: z.string().optional().catch(undefined) }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Integrations`) }] }),
});

function IntegrationsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const identities = useQuery(orpc.integrations.identities.queryOptions());
  const kinds = useQuery(orpc.integrations.kinds.queryOptions());
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const { t } = useLingui();
  const [dialog, setDialog] = useState<OpenDialog>();
  const [notice, setNotice] = useState("");
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const scopeList = scopes.data?.scopes ?? [];
  const filterScope = scopeList.find((scope) => scope.slug === search.scope);
  const close = () => {
    setDialog(undefined);
  };
  const dialogProps = {
    kinds: kinds.data?.kinds ?? [],
    scopes: scopeList,
    secrets: secrets.data?.secrets ?? [],
    onSaved: (name: string) => {
      setNotice(t`Saved the ${name} integration.`);
    },
    onClose: close,
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <CardTitle>
            <h2>
              <Trans>Integrations</Trans>
            </h2>
          </CardTitle>
          <CardDescription>
            <Trans>
              An integration connects a scope to an outside service with one
              credential. Agents use the integration of their scope or the
              nearest scope above. An event from the service wakes the agent
              that owns its object, or else the default agent of the scope, and
              posts carry the name of the sending agent.
            </Trans>
          </CardDescription>
        </div>
        <Button
          ref={newButtonRef}
          disabled={
            !kinds.isSuccess ||
            !scopes.isSuccess ||
            !secrets.isSuccess ||
            kinds.data.kinds.length === 0
          }
          onClick={() => {
            setNotice("");
            setDialog({ kind: "new" });
          }}
        >
          <PlusIcon aria-hidden />
          <Trans>New integration</Trans>
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <p role="status" className="sr-only">
          {notice}
        </p>
        <ScopeFilter
          scopes={scopeList}
          value={search.scope}
          onValueChange={(scope) => {
            void navigate({ search: scope === undefined ? {} : { scope } });
          }}
        />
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
            scopeId={
              search.scope === undefined ? undefined : (filterScope?.id ?? "")
            }
            scopes={scopes.data.scopes}
            identities={identities.data.identities}
            onAction={(kind, integration) => {
              setNotice("");
              setDialog({ kind, integration });
            }}
          />
        )}
      </CardContent>
      {dialog?.kind === "new" ? <IntegrationDialog {...dialogProps} /> : null}
      {dialog?.kind === "edit" ? (
        <IntegrationDialog
          key={dialog.integration.id}
          integration={dialog.integration}
          {...dialogProps}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <DeleteIntegrationDialog
          key={dialog.integration.id}
          integration={dialog.integration}
          scopeName={
            scopeList.find((scope) => scope.id === dialog.integration.scopeId)
              ?.name ?? ""
          }
          onClose={close}
          onDeleted={(name) => {
            close();
            setNotice(t`Deleted the ${name} integration.`);
            requestAnimationFrame(() => {
              newButtonRef.current?.focus();
            });
          }}
        />
      ) : null}
    </Card>
  );
}
