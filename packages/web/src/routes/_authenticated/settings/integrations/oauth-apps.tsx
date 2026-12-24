import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import { staticCrumb } from "@/components/page/Breadcrumbs";
import { DataTable, PrimaryCell } from "@/components/page/DataTable";
import { ConfirmDialog } from "@/components/page/FormDialog";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { RelatedRecordsList } from "@/components/page/RelatedRecordsSummary";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { OAuthAppDto } from "@/definitions/oauth.defn";
import { orpc } from "@/lib/orpc";

import { IntegrationTabs } from "../-integrations/IntegrationTabs";
import { GoogleAppDialog } from "../-oauth/GoogleAppDialog";
import { OAuthAppDialog } from "../-oauth/OAuthAppDialog";
import { SignInAppDialog } from "../-oauth/SignInAppDialog";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/oauth-apps",
)({
  component: OAuthAppsPage,
  staticData: { crumbs: staticCrumb(msg`OAuth apps`) },
});

type Open =
  | { kind: "new"; provider: OAuthAppDto["provider"] }
  | { kind: "edit" | "delete"; app: OAuthAppDto }
  | undefined;

function host(app: OAuthAppDto) {
  try {
    return new URL(app.issuerUrl ?? app.authorizationEndpoint).host;
  } catch {
    return "";
  }
}

function OAuthAppsPage() {
  const { t } = useLingui();
  const apps = useQuery(orpc.oauth.apps.queryOptions());
  const [open, setOpen] = useState<Open>();
  const [notice, setNotice] = useState("");
  const close = () => {
    setOpen(undefined);
  };
  const list = apps.data?.apps ?? [];
  const actionsLabel = (name: string) => t`Actions for ${name}`;
  const saved = (name: string, reconnectRequired: number) => {
    setNotice(
      reconnectRequired === 0
        ? t`Saved the ${name} OAuth app.`
        : t`Saved the ${name} OAuth app. Its account connections need reconnect.`,
    );
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title={<Trans>Integrations</Trans>}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={apps.data === undefined}
              render={<Button />}
            >
              <PlusIcon aria-hidden />
              <Trans>New OAuth app</Trans>
              <ChevronDownIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto">
              {(["google", "github", "gitlab", "generic"] as const).map(
                (provider) => (
                  <DropdownMenuItem
                    key={provider}
                    onClick={() => {
                      setNotice("");
                      setOpen({ kind: "new", provider });
                    }}
                  >
                    {provider === "google" ? (
                      <Trans>Google</Trans>
                    ) : provider === "github" ? (
                      <Trans>GitHub</Trans>
                    ) : provider === "gitlab" ? (
                      <Trans>GitLab</Trans>
                    ) : (
                      <Trans>Custom OAuth provider</Trans>
                    )}
                  </DropdownMenuItem>
                ),
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <IntegrationTabs />
      <p role="status" className="sr-only">
        {notice}
      </p>
      {apps.isError ? (
        apps.data === undefined ? (
          <ErrorState
            message={<Trans>OAuth apps could not be loaded.</Trans>}
            onRetry={() => void apps.refetch()}
            isRetrying={apps.isFetching}
          />
        ) : (
          <InlineError
            message={<Trans>OAuth apps could not be refreshed.</Trans>}
            onRetry={() => void apps.refetch()}
            isRetrying={apps.isFetching}
          />
        )
      ) : null}
      {apps.isPending ? (
        <SkeletonRows variant="table" label={t`Loading OAuth apps…`} />
      ) : list.length === 0 && apps.data !== undefined ? (
        <EmptyState
          title={<Trans>No OAuth apps yet</Trans>}
          description={
            <Trans>Add an app to link accounts of its provider.</Trans>
          }
        />
      ) : apps.data === undefined ? null : (
        <DataTable
          caption={t`OAuth apps`}
          rows={list}
          getRowId={(app) => app.id}
          columns={[
            {
              id: "name",
              header: <Trans>App</Trans>,
              keepOnMobile: true,
              cell: (app) => (
                <button
                  type="button"
                  className="w-full min-w-0 rounded-sm text-start outline-none hover:underline hover:decoration-input hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setNotice("");
                    setOpen({ kind: "edit", app });
                  }}
                >
                  <PrimaryCell name={app.name} secondary={host(app)} />
                </button>
              ),
            },
            {
              id: "connections",
              header: <Trans>Account connections</Trans>,
              className: "w-44",
              visibleFrom: "lg",
              cell: (app) =>
                app.provider === "github" || app.provider === "gitlab" ? (
                  <span className="text-muted-foreground">
                    <Trans>Links people</Trans>
                  </span>
                ) : app.connections.length === 0 ? (
                  <span className="text-muted-foreground">
                    <Trans>None</Trans>
                  </span>
                ) : (
                  <Plural
                    value={app.connections.length}
                    one="# account"
                    other="# accounts"
                  />
                ),
            },
            {
              id: "state",
              header: <Trans>State</Trans>,
              keepOnMobile: true,
              className: "w-52",
              cell: (app) =>
                app.credentialsRejectedAt === null ? (
                  <StateIndicator state="quiet">
                    <Trans>Ready</Trans>
                  </StateIndicator>
                ) : (
                  <StateIndicator state="attention">
                    <Trans>Credentials rejected</Trans>
                  </StateIndicator>
                ),
            },
            {
              id: "actions",
              header: <span className="sr-only">{t`Actions`}</span>,
              keepOnMobile: true,
              align: "end",
              className: "w-12",
              cell: (app) => (
                <ActionsMenu label={actionsLabel(app.name)}>
                  <DropdownMenuItem
                    onClick={() => {
                      setOpen({ kind: "edit", app });
                    }}
                  >
                    <Trans>Edit</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      setOpen({ kind: "delete", app });
                    }}
                  >
                    <Trans>Delete</Trans>
                  </DropdownMenuItem>
                </ActionsMenu>
              ),
            },
          ]}
        />
      )}
      {open?.kind === "new" || open?.kind === "edit" ? (
        <AppDialog
          provider={open.kind === "new" ? open.provider : open.app.provider}
          app={open.kind === "edit" ? open.app : undefined}
          redirectUri={apps.data?.redirectUri ?? ""}
          onClose={close}
          onSaved={saved}
        />
      ) : null}
      {open?.kind === "delete" ? (
        <DeleteOAuthAppDialog
          app={open.app}
          onClose={close}
          onDeleted={(name) => {
            setNotice(t`Deleted the ${name} OAuth app.`);
          }}
        />
      ) : null}
    </div>
  );
}

function AppDialog({
  provider,
  ...props
}: {
  provider: OAuthAppDto["provider"];
  app: OAuthAppDto | undefined;
  redirectUri: string;
  onSaved: (name: string, reconnectRequired: number) => void;
  onClose: () => void;
}) {
  if (provider === "github" || provider === "gitlab")
    return <SignInAppDialog provider={provider} {...props} />;
  if (provider === "google") return <GoogleAppDialog {...props} />;
  return <OAuthAppDialog {...props} />;
}

function DeleteOAuthAppDialog({
  app,
  onClose,
  onDeleted,
}: {
  app: OAuthAppDto;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const queryClient = useQueryClient();
  const name = app.name;
  const { t } = useLingui();
  const count = app.connections.length;
  const remove = useMutation(
    orpc.oauth.deleteApp.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.oauth.key() });
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onDeleted(name);
        onClose();
      },
    }),
  );
  return (
    <ConfirmDialog
      title={<Trans>Delete the {name} OAuth app?</Trans>}
      description={
        count === 0 ? (
          <Trans>No account connections use it.</Trans>
        ) : (
          <>
            <Plural
              value={count}
              one="It unlinks # account connection and deletes its tokens and grants."
              other="It unlinks # account connections and deletes their tokens and grants."
            />{" "}
            {app.revocationEndpoint === null ? (
              <Trans>
                The app has no revocation endpoint, so revoke the access at the
                provider.
              </Trans>
            ) : (
              <Trans>The tokens are also revoked at the provider.</Trans>
            )}
          </>
        )
      }
      confirmLabel={
        count === 0 ? (
          <Trans>Delete app</Trans>
        ) : (
          <Trans>Delete app and unlink</Trans>
        )
      }
      onClose={onClose}
      onConfirm={() => {
        remove.mutate({ appId: app.id });
      }}
      isPending={remove.isPending}
      error={
        remove.isError ? (
          <Trans>The OAuth app could not be deleted. Try again.</Trans>
        ) : undefined
      }
    >
      {count === 0 ? null : (
        <RelatedRecordsList
          title={t`Account connections`}
          items={app.connections.map((item) => ({
            id: item.id,
            label: item.name,
            link: {
              to: "/settings/integrations/$integrationId",
              params: { integrationId: item.id },
            },
          }))}
        />
      )}
    </ConfirmDialog>
  );
}
