import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import * as z from "zod";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import { staticCrumb } from "@/components/page/Breadcrumbs";
import {
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import { ConfirmDialog } from "@/components/page/FormDialog";
import { clampPage } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import {
  type RelatedRecord,
  RelatedRecordsList,
  RelatedRecordsSummary,
} from "@/components/page/RelatedRecordsSummary";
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
import { oauthAppAttention } from "../-oauth/oauthAppAttention";
import { OAuthAppDialog } from "../-oauth/OAuthAppDialog";
import { SignInAppDialog } from "../-oauth/SignInAppDialog";

const pageSize = 20;

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/oauth-apps",
)({
  validateSearch: z.object({
    q: z.string().optional().catch(undefined),
    page: z.coerce.number().int().positive().optional().catch(undefined),
    app: z.uuid().optional().catch(undefined),
  }),
  component: OAuthAppsPage,
  staticData: { crumbs: staticCrumb(msg`OAuth apps`) },
});

type Open =
  | { kind: "new"; provider: OAuthAppDto["provider"] }
  | { kind: "delete"; app: OAuthAppDto }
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
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const close = () => {
    setOpen(undefined);
  };
  const list = apps.data?.apps ?? [];
  const editing = list.find((app) => app.id === search.app);
  const edit = (id: string | undefined) => {
    setNotice("");
    void navigate({ search: { ...search, app: id }, resetScroll: false });
  };
  const needle = (search.q ?? "").trim().toLocaleLowerCase();
  const matches = list.filter((app) =>
    [app.name, host(app), ...app.connections.map((item) => item.name)].some(
      (value) => value.toLocaleLowerCase().includes(needle),
    ),
  );
  const page = clampPage(search.page ?? 1, matches.length, pageSize);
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
        <div className="space-y-3">
          <ListToolbar>
            <ListSearch
              label={t`Search OAuth apps`}
              placeholder={t`Search OAuth apps`}
              value={search.q ?? ""}
              onChange={(q) =>
                void navigate({
                  search: { ...search, q: q || undefined, page: undefined },
                  replace: true,
                })
              }
            />
          </ListToolbar>
          {matches.length === 0 ? (
            <EmptyState title={<Trans>No matching OAuth apps</Trans>} />
          ) : (
            <DataTable
              caption={t`OAuth apps`}
              rows={matches.slice((page - 1) * pageSize, page * pageSize)}
              getRowId={(app) => app.id}
              columns={[
                {
                  id: "name",
                  header: <Trans>App</Trans>,
                  keepOnMobile: true,
                  cell: (app) => (
                    <div className="min-w-0 py-1.5">
                      <button
                        type="button"
                        className="w-full min-w-0 rounded-sm text-start outline-none hover:underline hover:decoration-input hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => {
                          edit(app.id);
                        }}
                      >
                        <PrimaryCell
                          name={
                            <span className="[overflow-wrap:anywhere] whitespace-normal">
                              {app.name}
                            </span>
                          }
                          secondary={host(app)}
                        />
                      </button>
                      <div className="@min-[32rem]:hidden">
                        <AppUsage app={app} compact />
                      </div>
                    </div>
                  ),
                },
                {
                  id: "usage",
                  header: <Trans>Used by</Trans>,
                  cell: (app) => <AppUsage app={app} />,
                },
                {
                  id: "problem",
                  header: <Trans>Problem</Trans>,
                  keepOnMobile: true,
                  className: "w-52 @max-[32rem]:w-48",
                  cell: (app) => <AppProblems app={app} />,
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
                          edit(app.id);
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
          <TableFooter
            page={page}
            pageSize={pageSize}
            total={matches.length}
            onPage={(next) =>
              void navigate({ search: { ...search, page: next } })
            }
          />
        </div>
      )}
      {open?.kind === "new" ? (
        <AppDialog
          provider={open.provider}
          app={undefined}
          redirectUri={apps.data?.redirectUri ?? ""}
          onClose={close}
          onSaved={saved}
        />
      ) : null}
      {editing === undefined ? null : (
        <AppDialog
          key={editing.id}
          provider={editing.provider}
          app={editing}
          redirectUri={apps.data?.redirectUri ?? ""}
          onClose={() => {
            void navigate({
              search: { ...search, app: undefined },
              replace: true,
              resetScroll: false,
            });
          }}
          onSaved={saved}
        />
      )}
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

function AppUsage({
  app,
  compact = false,
}: {
  app: OAuthAppDto;
  compact?: boolean;
}) {
  const { t } = useLingui();
  if (app.provider === "github" || app.provider === "gitlab")
    return (
      <Link
        to="/settings/people"
        className="text-xs underline decoration-input underline-offset-4"
      >
        <Trans>People</Trans>
      </Link>
    );
  if (app.connections.length === 0)
    return (
      <span className="text-xs text-muted-foreground">
        <Trans>Not used</Trans>
      </span>
    );
  const count = app.connections.length;
  return (
    <RelatedRecordsSummary
      title={t`Account connections`}
      countLabel={null}
      maxVisible={1}
      summary={
        compact && count > 1 ? (
          <Plural value={count} one="# connection" other="# connections" />
        ) : undefined
      }
      items={app.connections.map(connectionRecord)}
    />
  );
}

function AppProblems({ app }: { app: OAuthAppDto }) {
  const problems = oauthAppAttention(app);
  return (
    <span className="flex flex-col items-start gap-1">
      {problems.map((problem) => (
        <StateIndicator key={problem} state="attention">
          {problem === "credentials-rejected" ? (
            <Trans>Credentials rejected</Trans>
          ) : (
            <Trans>Gmail pushes rejected</Trans>
          )}
        </StateIndicator>
      ))}
    </span>
  );
}

function connectionRecord(
  item: OAuthAppDto["connections"][number],
): RelatedRecord {
  return {
    id: item.id,
    label: item.name,
    link: {
      to: "/settings/integrations/$integrationId",
      params: { integrationId: item.id },
    },
  };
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
          items={app.connections.map(connectionRecord)}
        />
      )}
    </ConfirmDialog>
  );
}
