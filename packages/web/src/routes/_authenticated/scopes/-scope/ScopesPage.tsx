import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";

import { useAgentLabels } from "@/components/agent/AgentName";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Page } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { DeleteScopeDialog } from "./DeleteScopeDialog";
import { InstructionsDialog } from "./InstructionsDialog";
import { MoveAgentDialog } from "./MoveAgentDialog";
import { OrganizationDetail } from "./OrganizationDetail";
import { ScopeDetail } from "./ScopeDetail";
import { ScopeDialog } from "./ScopeDialog";
import { ScopeList } from "./ScopeList";
import type { ScopesSearchParams } from "./scopesSearch";

export type AgentNotice = {
  agentId: string;
  kind: "moved" | "granted" | "revoked";
};

export type ScopeDialogState =
  | { kind: "new" }
  | { kind: "organization"; instructions: string }
  | {
      kind: "edit" | "delete" | "instructions" | "trust";
      scope: ScopeDto;
    }
  | { kind: "move"; agentId: string }
  | undefined;

export function ScopesPage({
  slug,
  search,
}: {
  slug: string | undefined;
  search: ScopesSearchParams;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const [dialog, setDialog] = useState<ScopeDialogState>();
  const { label } = useAgentLabels();
  const [notice, setNotice] = useState<string | AgentNotice>("");
  const scopeList = scopes.data?.scopes ?? [];
  const agentList = agents.data?.agents ?? [];
  const moving =
    dialog?.kind === "move"
      ? agentList.find((agent) => agent.id === dialog.agentId)
      : undefined;
  const selected =
    slug === undefined
      ? undefined
      : scopeList.find((scope) => scope.slug === slug);

  const open = (next: ScopeDialogState) => {
    setNotice("");
    setDialog(next);
  };
  const close = () => {
    setDialog(undefined);
  };
  const focusLater = (selector: string) => {
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(selector)?.focus();
    });
  };
  const goTo = (scope: ScopeDto | undefined) => {
    void navigate(
      scope === undefined
        ? {
            to: "/scopes",
            search: { ...search, historyPage: undefined, org: undefined },
          }
        : {
            to: "/scopes/$scope",
            params: { scope: scope.slug },
            search: { ...search, historyPage: undefined, org: undefined },
          },
    );
  };

  function agentNotice({ agentId, kind }: AgentNotice) {
    const name = label(agentId);
    switch (kind) {
      case "moved":
        return t`Moved ${name}.`;
      case "granted":
        return t`${name} now manages its scope.`;
      case "revoked":
        return t`${name} no longer manages its scope.`;
    }
  }

  return (
    <Page className="max-w-7xl">
      {slug === undefined ? (
        <h1 className="text-title lg:hidden">
          <Trans>Scopes</Trans>
        </h1>
      ) : null}
      <p role="status" className="sr-only">
        {typeof notice === "string" ? notice : agentNotice(notice)}
      </p>
      {(scopes.isError || agents.isError) &&
      scopes.data !== undefined &&
      agents.data !== undefined ? (
        <InlineError
          message={t`The scopes could not be refreshed.`}
          onRetry={() => {
            void scopes.refetch();
            void agents.refetch();
          }}
          isRetrying={scopes.isFetching || agents.isFetching}
        />
      ) : null}
      {scopes.isPending || agents.isPending ? (
        <SkeletonRows label={t`Loading scopes`} rows={6} />
      ) : (scopes.isError && scopes.data === undefined) ||
        (agents.isError && agents.data === undefined) ? (
        <ErrorState
          message={<Trans>The scopes could not be loaded.</Trans>}
          onRetry={() => {
            void scopes.refetch();
            void agents.refetch();
          }}
          isRetrying={scopes.isFetching || agents.isFetching}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-8">
          <div
            className={cn(
              "lg:border-e lg:pe-5",
              (slug !== undefined || search.org === true) && "max-lg:hidden",
            )}
          >
            <ScopeList
              scopes={scopeList}
              agents={agentList}
              selectedId={selected?.id}
              organizationSelected={slug === undefined}
              search={{ ...search, historyPage: undefined }}
              onNew={() => {
                open({ kind: "new" });
              }}
            />
          </div>
          <div
            className={cn(
              "min-w-0 space-y-4",
              slug === undefined && search.org !== true && "max-lg:hidden",
            )}
          >
            <Link
              to="/scopes"
              search={{ ...search, historyPage: undefined, org: undefined }}
              className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline lg:hidden"
            >
              <ArrowLeftIcon aria-hidden className="size-4" />
              <Trans>All scopes</Trans>
            </Link>
            {slug === undefined ? (
              <OrganizationDetail
                onEdit={(instructions) => {
                  open({ kind: "organization", instructions });
                }}
              />
            ) : selected === undefined ? (
              <EmptyState
                title={<Trans>No scope has the slug {slug}.</Trans>}
                action={
                  <Button
                    variant="outline"
                    render={
                      <Link
                        to="/scopes"
                        search={{
                          ...search,
                          historyPage: undefined,
                          org: true,
                        }}
                      />
                    }
                  >
                    <Trans>Open Organization</Trans>
                  </Button>
                }
              />
            ) : (
              <ScopeDetail
                key={selected.id}
                scope={selected}
                canDelete={scopeList.length > 1}
                agents={agentList}
                list={agents.data}
                search={search}
                onDialog={open}
                onNotice={setNotice}
              />
            )}
          </div>
        </div>
      )}

      {dialog?.kind === "new" ? (
        <ScopeDialog
          onClose={close}
          onSaved={(saved) => {
            const name = saved.name;
            setNotice(t`Created the scope ${name}.`);
            goTo(saved);
          }}
        />
      ) : null}
      {dialog?.kind === "organization" ? (
        <InstructionsDialog
          target={{ kind: "organization", instructions: dialog.instructions }}
          onClose={close}
          onSaved={() => {
            setNotice(t`Saved the organization instructions.`);
          }}
        />
      ) : null}
      {dialog?.kind === "instructions" || dialog?.kind === "trust" ? (
        <InstructionsDialog
          key={`${dialog.kind}-${dialog.scope.id}`}
          target={{ kind: dialog.kind, scope: dialog.scope }}
          onClose={close}
          onSaved={() => {
            const scopeName = dialog.scope.name;
            setNotice(
              dialog.kind === "trust"
                ? t`Saved the trust policy of ${scopeName}.`
                : t`Saved the instructions of ${scopeName}.`,
            );
          }}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <ScopeDialog
          key={dialog.scope.id}
          scope={dialog.scope}
          onClose={close}
          onSaved={(saved) => {
            const name = saved.name;
            setNotice(t`Saved the scope ${name}.`);
          }}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <DeleteScopeDialog
          key={dialog.scope.id}
          scope={dialog.scope}
          onClose={close}
          onDeleted={(name) => {
            close();
            setNotice(t`Deleted the scope ${name}.`);
            goTo(undefined);
            focusLater("#scope-heading");
          }}
        />
      ) : null}
      {moving !== undefined ? (
        <MoveAgentDialog
          key={moving.id}
          agent={moving}
          scopes={scopeList}
          onClose={close}
          onMoved={() => {
            setNotice({ kind: "moved", agentId: moving.id });
            focusLater("#scope-heading");
          }}
        />
      ) : null}
    </Page>
  );
}
