import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import * as z from "zod";

import type { BreadcrumbRendererProps } from "@/components/page/Breadcrumbs";
import {
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import {
  clampPage,
  listSearchSchema,
  readListSort,
  nextListSort,
  writeListSort,
} from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { useStableOrder } from "@/components/page/useStableOrder";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScopePicker } from "@/components/ui/scope-picker";
import type { SecretDto } from "@/definitions/secret.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { DeleteSecretDialog } from "./-secrets/DeleteSecretDialog";
import { EligibilityDialog } from "./-secrets/EligibilityDialog";
import { filterSecrets } from "./-secrets/filterSecrets";
import { MoveSecretDialog } from "./-secrets/MoveSecretDialog";
import { SecretDialog } from "./-secrets/SecretDialog";
import {
  SecretUsageDialog,
  SecretUsageSummary,
} from "./-secrets/SecretUsageSummary";
import { ValueDialog } from "./-secrets/ValueDialog";

export const Route = createFileRoute("/_authenticated/settings/secrets")({
  component: SecretsPage,
  staticData: { Breadcrumb: SecretsBreadcrumb },
  validateSearch: listSearchSchema(["key", "scope", "state"] as const).extend({
    scope: z.string().optional().catch(undefined),
    needsValue: z.boolean().optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Raw secrets`) }] }),
});

function SecretsBreadcrumb({ render }: BreadcrumbRendererProps) {
  const { t } = useLingui();
  return render({
    label: t`Raw secrets`,
    linkOptions: { to: "/settings/secrets" },
  });
}

type OpenDialog =
  | { kind: "new" }
  | {
      kind:
        | "usage"
        | "eligibility"
        | "edit"
        | "value"
        | "move"
        | "deleteValue"
        | "delete";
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

  const tableRef = useRef<HTMLTableElement>(null);
  const sort = readListSort(search) ?? {
    key: "key" as const,
    direction: "asc" as const,
  };
  const scopeById = new Map(scopeList.map((scope) => [scope.id, scope]));
  const ordered = useStableOrder({
    rows: list,
    getId: (secret) => secret.id,
    orderKey: JSON.stringify([
      search.q,
      search.scope,
      search.needsValue,
      sort.key,
      sort.direction,
    ]),
    sort: (rows) =>
      rows.toSorted((a, b) => {
        const comparison =
          sort.key === "scope"
            ? (scopeById.get(a.scopeId)?.name ?? "").localeCompare(
                scopeById.get(b.scopeId)?.name ?? "",
              )
            : sort.key === "state"
              ? Number(a.valueSetAt !== null) - Number(b.valueSetAt !== null)
              : a.key.localeCompare(b.key);
        return (
          (sort.direction === "asc" ? comparison : -comparison) ||
          a.key.localeCompare(b.key)
        );
      }),
  });
  const pageSize = 20;
  const page = clampPage(search.page, list.length, pageSize);
  const close = () => {
    setDialog(undefined);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t`Raw secrets`}
        count={all.length}
        actions={
          <Button
            ref={newButtonRef}
            disabled={
              agents.data === undefined ||
              scopes.data === undefined ||
              secrets.data === undefined ||
              triggers.data === undefined
            }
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
        <ListToolbar className="[&>search]:sm:max-w-none">
          <ListSearch
            id={searchId}
            value={search.q ?? ""}
            label={t`Search raw secrets`}
            placeholder={t`Search raw secrets`}
            onChange={(q) => {
              void navigate({
                search: { ...search, q: q || undefined, page: undefined },
              });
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
                  page: undefined,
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
                  page: undefined,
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
          <SkeletonRows variant="table" label={t`Loading secrets…`} />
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
          <div>
            <DataTable
              caption={t`Raw secrets`}
              rows={ordered.rows.slice((page - 1) * pageSize, page * pageSize)}
              getRowId={(row) => row.id}
              sort={sort}
              onSort={(key) => {
                void navigate({
                  search: {
                    ...search,
                    ...writeListSort(nextListSort(sort, key)),
                    page: undefined,
                  },
                });
              }}
              focusRef={tableRef}
              columns={[
                {
                  id: "key",
                  header: t`Secret`,
                  sortKey: "key",
                  keepOnMobile: true,
                  cell: (secret) => (
                    <PrimaryCell
                      name={
                        <span className="font-mono text-xs" title={secret.key}>
                          {secret.key}
                        </span>
                      }
                      secondary={secret.description || undefined}
                    />
                  ),
                },
                {
                  id: "scope",
                  header: t`Owner scope`,
                  sortKey: "scope",
                  className: "w-1/5",
                  cell: (secret) => (
                    <div>
                      <ScopeLink
                        compact
                        scope={scopeById.get(secret.scopeId)}
                      />
                      <p className="text-xs text-muted-foreground">
                        {secret.includeChildScopes ? (
                          <Trans>Includes child scopes</Trans>
                        ) : (
                          <Trans>This scope only</Trans>
                        )}
                      </p>
                    </div>
                  ),
                },
                {
                  id: "usage",
                  header: t`Used by`,
                  className: "w-1/5",
                  cell: (secret) => (
                    <SecretUsageSummary
                      secret={secret}
                      agents={agentList}
                      scopes={scopeList}
                      triggers={triggerList}
                    />
                  ),
                },
                {
                  id: "state",
                  header: t`State`,
                  sortKey: "state",
                  keepOnMobile: true,
                  className: "w-32",
                  cell: (secret) =>
                    secret.valueSetAt === null ? (
                      <StateIndicator state="attention">
                        <Trans>Needs value</Trans>
                      </StateIndicator>
                    ) : (
                      <StateIndicator state="quiet">
                        <Trans>Set</Trans>
                      </StateIndicator>
                    ),
                },
                {
                  id: "actions",
                  header: (
                    <span className="sr-only">
                      <Trans>Actions</Trans>
                    </span>
                  ),
                  keepOnMobile: true,
                  className: "w-14",
                  align: "end",
                  cell: (secret) => (
                    <SecretActions
                      secret={secret}
                      onAction={(kind) => {
                        setNotice("");
                        setDialog({ kind, secret });
                      }}
                    />
                  ),
                },
              ]}
            />
            <TableFooter
              tableRef={tableRef}
              stale={ordered.stale}
              onResort={ordered.resort}
              page={page}
              pageSize={pageSize}
              total={list.length}
              onPage={(next) => {
                void navigate({ search: { ...search, page: next } });
              }}
            />
          </div>
        )}
      </div>

      {dialog?.kind === "eligibility" ? (
        <EligibilityDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          agents={agentList}
          scopes={scopeList}
          onClose={close}
          onSaved={() => {
            const key = dialog.secret.key;
            setNotice(t`Saved grant eligibility for ${key}.`);
          }}
        />
      ) : null}
      {dialog?.kind === "usage" ? (
        <SecretUsageDialog
          secret={dialog.secret}
          agents={agentList}
          triggers={triggerList}
          scopes={scopeList}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "new" ? (
        <SecretDialog
          agents={agentList}
          scopes={scopeList}
          triggers={triggerList}
          existingSecrets={all}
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
          existingSecrets={all}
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

function SecretActions({
  secret,
  onAction,
}: {
  secret: SecretDto;
  onAction: (
    kind:
      | "usage"
      | "eligibility"
      | "edit"
      | "value"
      | "move"
      | "deleteValue"
      | "delete",
  ) => void;
}) {
  const { t } = useLingui();
  const key = secret.key;
  const setAt = secret.valueSetAt ?? undefined;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="pointer-coarse:size-11"
            aria-label={t`Actions for ${key}`}
          />
        }
      >
        <EllipsisIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onClick={() => {
            onAction("usage");
          }}
        >
          <Trans>View usage</Trans>
        </DropdownMenuItem>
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
            onAction("eligibility");
          }}
        >
          <Trans>Edit grant eligibility</Trans>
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
  );
}
