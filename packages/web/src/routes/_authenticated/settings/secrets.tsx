import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import * as z from "zod";

import type { BreadcrumbRendererProps } from "@/components/page/Breadcrumbs";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import { ScopePicker } from "@/components/ui/scope-picker";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";
import { scopeTree } from "@/lib/scopeTree";

import { DeleteSecretDialog } from "./-secrets/DeleteSecretDialog";
import { filterSecrets } from "./-secrets/filterSecrets";
import { MoveSecretDialog } from "./-secrets/MoveSecretDialog";
import { SecretDialog } from "./-secrets/SecretDialog";
import { SecretUsageSummary } from "./-secrets/SecretUsageSummary";
import { ValueDialog } from "./-secrets/ValueDialog";

export const Route = createFileRoute("/_authenticated/settings/secrets")({
  component: SecretsPage,
  staticData: { Breadcrumb: SecretsBreadcrumb },
  validateSearch: z.object({
    scope: z.string().optional().catch(undefined),
    q: z.string().optional().catch(undefined),
    needsValue: z.boolean().optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Secrets`) }] }),
});

function SecretsBreadcrumb({ render }: BreadcrumbRendererProps) {
  const { t } = useLingui();
  return render({
    label: t`Secrets`,
    linkOptions: { to: "/settings/secrets" },
  });
}

type OpenDialog =
  | { kind: "new" }
  | {
      kind: "edit" | "value" | "move" | "deleteValue" | "delete";
      secret: SecretDto;
    }
  | undefined;

function SecretsPage() {
  const { t } = useLingui();
  const searchId = useId();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const requests = [secrets, agents, scopes, triggers];
  const initialError = requests.some(
    (request) => request.isError && request.data === undefined,
  );
  const refreshError =
    requests.some((request) => request.isError) &&
    requests.every((request) => request.data !== undefined);
  const retry = () => {
    for (const request of requests) void request.refetch();
  };
  const [dialog, setDialog] = useState<OpenDialog>();
  const [notice, setNotice] = useState("");
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const agentList = agents.data?.agents ?? [];
  const scopeList = scopes.data?.scopes ?? [];
  const triggerList = triggers.data?.triggers ?? [];
  const filterScope = scopeList.find((scope) => scope.slug === search.scope);
  const all = secrets.data?.secrets ?? [];
  const list = filterSecrets(all, scopeList, search);

  const close = () => {
    setDialog(undefined);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t`Secrets`}
        count={all.length}
        actions={
          <Button
            ref={newButtonRef}
            disabled={agents.data === undefined || scopes.data === undefined}
            onClick={() => {
              setNotice("");
              setDialog({ kind: "new" });
            }}
          >
            <PlusIcon aria-hidden />
            <Trans>New secret</Trans>
          </Button>
        }
      />
      <div className="space-y-4">
        <p role="status" className="sr-only">
          {notice}
        </p>
        <ListToolbar>
          <ListSearch
            id={searchId}
            value={search.q ?? ""}
            label={t`Search secrets`}
            onChange={(q) => {
              void navigate({ search: { ...search, q: q || undefined } });
            }}
          />
          <ScopePicker
            scopes={scopeList}
            variant="filter"
            value={filterScope?.id ?? null}
            onValueChange={(id) => {
              void navigate({
                search: {
                  ...search,
                  scope: scopeList.find((scope) => scope.id === id)?.slug,
                },
              });
            }}
          />
          <Button
            variant="ghost"
            aria-pressed={search.needsValue === true}
            onClick={() => {
              void navigate({
                search: {
                  ...search,
                  needsValue: search.needsValue ? undefined : true,
                },
              });
            }}
          >
            <Trans>Needs value</Trans>
          </Button>
        </ListToolbar>
        {refreshError ? (
          <InlineError
            message={t`The secrets could not be refreshed.`}
            onRetry={retry}
            isRetrying={requests.some((request) => request.isFetching)}
          />
        ) : null}
        {secrets.isPending ||
        agents.isPending ||
        scopes.isPending ||
        triggers.isPending ? (
          <SkeletonRows variant="prose" label={t`Loading secrets…`} />
        ) : initialError ? (
          <ErrorState
            message={t`The secrets could not be loaded.`}
            onRetry={retry}
            isRetrying={requests.some((request) => request.isFetching)}
          />
        ) : list.length === 0 ? (
          <EmptyState
            title={
              all.length === 0 ? t`No secrets yet` : t`No matching secrets`
            }
            description={
              all.length === 0
                ? t`Create a secret to grant agents access.`
                : t`Change the search or filters.`
            }
            action={
              all.length === 0 ? undefined : (
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigate({ search: {} });
                    document.getElementById(searchId)?.focus();
                  }}
                >
                  <Trans>Clear filters</Trans>
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-6">
            {scopeTree(scopeList).map(({ scope }) => {
              const group = list.filter(
                (secret) => secret.scopeId === scope.id,
              );
              return group.length === 0 ? null : (
                <Section
                  key={scope.id}
                  title={<ScopeLink scope={scope} />}
                  count={group.length}
                >
                  <ul className="divide-y border-y">
                    {group.map((secret) => (
                      <SecretRow
                        key={secret.id}
                        secret={secret}
                        agents={agentList}
                        triggers={triggerList}
                        scopes={scopeList}
                        onAction={(kind) => {
                          setNotice("");
                          setDialog({ kind, secret });
                        }}
                      />
                    ))}
                  </ul>
                </Section>
              );
            })}
          </div>
        )}
      </div>

      {dialog?.kind === "new" ? (
        <SecretDialog
          agents={agentList}
          scopes={scopeList}
          defaultScopeId={filterScope?.id}
          onSaved={(key) => {
            setNotice(t`Saved the secret ${key}.`);
          }}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <SecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          agents={agentList}
          scopes={scopeList}
          onSaved={(key) => {
            setNotice(t`Saved the secret ${key}.`);
          }}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "value" ? (
        <ValueDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          onClose={close}
          onSaved={(key) => {
            close();
            setNotice(t`Saved the value of ${key}.`);
          }}
        />
      ) : null}
      {dialog?.kind === "move" ? (
        <MoveSecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          scopes={scopeList}
          agents={agentList}
          triggers={triggerList}
          onClose={close}
          onMoved={(key, scopeName) => {
            setNotice(t`Moved the secret ${key} to ${scopeName}.`);
          }}
        />
      ) : null}
      {dialog?.kind === "delete" || dialog?.kind === "deleteValue" ? (
        <DeleteSecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          what={dialog.kind === "delete" ? "secret" : "value"}
          onClose={close}
          onDeleted={(key) => {
            const deletedSecret = dialog.kind === "delete";
            close();
            setNotice(
              deletedSecret
                ? t`Deleted the secret ${key}.`
                : t`Deleted the value of ${key}.`,
            );
            if (deletedSecret) {
              requestAnimationFrame(() => {
                newButtonRef.current?.focus();
              });
            }
          }}
        />
      ) : null}
    </div>
  );
}

function SecretRow({
  secret,
  agents,
  triggers,
  scopes,
  onAction,
}: {
  secret: SecretDto;
  agents: AgentDto[];
  triggers: TriggerDto[];
  scopes: ScopeDto[];
  onAction: (
    kind: "edit" | "value" | "move" | "deleteValue" | "delete",
  ) => void;
}) {
  const { t } = useLingui();
  const key = secret.key;
  const setAt = secret.valueSetAt ?? undefined;

  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <p className="break-words">
          <span className="font-mono font-medium">{key}</span>
        </p>
        {secret.description === "" ? null : (
          <p className="text-sm break-words">{secret.description}</p>
        )}
        <div className="space-y-1 text-sm text-muted-foreground">
          {setAt === undefined ? (
            <StateIndicator state="attention">
              <Trans>Needs value</Trans>
            </StateIndicator>
          ) : (
            <StateIndicator state="quiet">
              <span>
                <Trans>
                  Value set <RelativeTime date={setAt} />
                </Trans>
              </span>
            </StateIndicator>
          )}
          <SecretUsageSummary
            secret={secret}
            agents={agents}
            triggers={triggers}
            scopes={scopes}
          />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Actions for ${key}`}
              />
            }
          >
            <EllipsisIcon aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => {
                onAction("value");
              }}
            >
              {setAt === undefined ? (
                <Trans>Set value</Trans>
              ) : (
                <Trans>Replace value</Trans>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                onAction("edit");
              }}
            >
              <Trans>Edit</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                onAction("move");
              }}
            >
              <Trans>Move to scope</Trans>
            </DropdownMenuItem>
            {setAt === undefined ? null : (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  onAction("deleteValue");
                }}
              >
                <Trans>Delete value</Trans>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                onAction("delete");
              }}
            >
              <Trans>Delete secret</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
