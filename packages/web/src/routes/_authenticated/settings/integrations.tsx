import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import * as z from "zod";

import type { BreadcrumbRendererProps } from "@/components/page/Breadcrumbs";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { ScopePicker } from "@/components/ui/scope-picker";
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
  staticData: {
    Breadcrumb: ({ render }: BreadcrumbRendererProps) =>
      render({
        label: <Trans>Integrations</Trans>,
        linkOptions: { to: "/settings/integrations" },
      }),
  },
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
  const initialReadFailed = [
    integrations,
    scopes,
    identities,
    kinds,
    secrets,
  ].some((query) => query.isError && query.data === undefined);
  const ReadError = initialReadFailed ? ErrorState : InlineError;
  const close = () => {
    setDialog(undefined);
  };
  const dialogProps = {
    kinds: kinds.data?.kinds ?? [],
    scopes: scopeList,
    defaultScopeId: filterScope?.id,
    secrets: secrets.data?.secrets ?? [],
    onSaved: (name: string) => {
      setNotice(t`Saved the ${name} integration.`);
    },
    onClose: close,
  };

  return (
    <>
      <PageHeader
        title={<Trans>Integrations</Trans>}
        actions={
          <Button
            ref={newButtonRef}
            disabled={
              kinds.data === undefined ||
              scopes.data === undefined ||
              secrets.data === undefined ||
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
        }
      />
      <div className="mt-6 space-y-4">
        <p role="status" className="sr-only">
          {notice}
        </p>
        <ListToolbar>
          {(integrations.data?.integrations.length ?? 0) > 0 ? (
            <a
              href="#integration-people"
              className="inline-flex min-h-8 items-center rounded-sm px-2 text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
            >
              <Trans>People</Trans>
            </a>
          ) : null}
          <ScopePicker
            scopes={scopeList}
            value={filterScope?.id ?? null}
            variant="filter"
            onValueChange={(scopeId) => {
              const scope = scopeList.find((item) => item.id === scopeId)?.slug;
              void navigate({ search: scope === undefined ? {} : { scope } });
            }}
          />
        </ListToolbar>
        {integrations.isError ||
        scopes.isError ||
        identities.isError ||
        kinds.isError ||
        secrets.isError ? (
          <ReadError
            message={
              initialReadFailed ? (
                <Trans>Integrations could not be loaded.</Trans>
              ) : (
                <Trans>Integrations could not be refreshed.</Trans>
              )
            }
            isRetrying={
              integrations.isFetching ||
              scopes.isFetching ||
              identities.isFetching ||
              kinds.isFetching ||
              secrets.isFetching
            }
            onRetry={() => {
              void integrations.refetch();
              void scopes.refetch();
              void identities.refetch();
              void kinds.refetch();
              void secrets.refetch();
            }}
          />
        ) : null}
        {integrations.data !== undefined &&
        scopes.data !== undefined &&
        identities.data !== undefined &&
        kinds.data !== undefined &&
        secrets.data !== undefined ? (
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
        ) : initialReadFailed ? null : (
          <SkeletonRows variant="prose" label={t`Loading integrations…`} />
        )}
      </div>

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
    </>
  );
}
