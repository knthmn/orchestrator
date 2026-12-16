import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";

import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Page } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { DefaultAgentDialog } from "./DefaultAgentDialog";
import { DeleteScopeDialog } from "./DeleteScopeDialog";
import { InstructionsDialog } from "./InstructionsDialog";
import { MoveAgentDialog } from "./MoveAgentDialog";
import { MoveScopeDialog } from "./MoveScopeDialog";
import { ScopeDetail } from "./ScopeDetail";
import { ScopeDialog } from "./ScopeDialog";
import type { ScopesSearchParams } from "./scopesSearch";
import { ScopeTree } from "./ScopeTree";

export type ScopeDialogState =
  | { kind: "new"; parent: ScopeDto }
  | {
      kind: "moveScope" | "edit" | "delete" | "default" | "instructions";
      scope: ScopeDto;
    }
  | { kind: "move"; agent: AgentDto }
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
  const [notice, setNotice] = useState("");
  const scopeList = scopes.data?.scopes ?? [];
  const agentList = agents.data?.agents ?? [];
  const root = scopeList.find((scope) => scope.parentId === null);
  const selected =
    slug === undefined ? root : scopeList.find((scope) => scope.slug === slug);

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
  const goTo = (scope: ScopeDto) => {
    void navigate({
      to: "/scopes/$scope",
      params: { scope: scope.slug },
      search: { ...search, historyPage: undefined },
    });
  };

  return (
    <Page className="max-w-7xl">
      {slug === undefined ? (
        <h1 className="text-title lg:hidden">
          <Trans>Scopes</Trans>
        </h1>
      ) : null}
      <p role="status" className="sr-only">
        {notice}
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
        (agents.isError && agents.data === undefined) ||
        root === undefined ? (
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
              slug !== undefined && "max-lg:hidden",
            )}
          >
            <ScopeTree
              scopes={scopeList}
              agents={agentList}
              selectedId={slug === undefined ? undefined : selected?.id}
              rootSelected={slug === undefined}
              search={{ ...search, historyPage: undefined }}
            />
          </div>
          <div
            className={cn(
              "min-w-0 space-y-4",
              slug === undefined && "max-lg:hidden",
            )}
          >
            <Link
              to="/scopes"
              search={{ ...search, historyPage: undefined }}
              className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline lg:hidden"
            >
              <ArrowLeftIcon aria-hidden className="size-4" />
              <Trans>All scopes</Trans>
            </Link>
            {selected === undefined ? (
              <EmptyState
                title={<Trans>No scope has the slug {slug}.</Trans>}
                action={
                  <Button
                    variant="outline"
                    render={
                      <Link
                        to="/scopes"
                        search={{ ...search, historyPage: undefined }}
                      />
                    }
                  >
                    <Trans>Open the root scope</Trans>
                  </Button>
                }
              />
            ) : (
              <ScopeDetail
                key={selected.id}
                scope={selected}
                scopes={scopeList}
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
          parent={dialog.parent}
          onClose={close}
          onSaved={(saved) => {
            const name = saved.name;
            setNotice(t`Created the scope ${name}.`);
            goTo(saved);
          }}
        />
      ) : null}
      {dialog?.kind === "instructions" ? (
        <InstructionsDialog
          key={dialog.scope.id}
          scope={dialog.scope}
          onClose={close}
          onSaved={() => {
            const scopeName = dialog.scope.name;
            setNotice(t`Saved the instructions of ${scopeName}.`);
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
          scopes={scopeList}
          onClose={close}
          onDeleted={(name) => {
            const parent = scopeList.find(
              (scope) => scope.id === dialog.scope.parentId,
            );
            close();
            setNotice(t`Deleted the scope ${name}.`);
            if (parent !== undefined) goTo(parent);
            focusLater("#scope-heading");
          }}
        />
      ) : null}
      {dialog?.kind === "default" ? (
        <DefaultAgentDialog
          key={dialog.scope.id}
          scope={dialog.scope}
          agents={agentList}
          onClose={close}
          onSaved={(agentName) => {
            const scopeName = dialog.scope.name;
            setNotice(
              agentName === undefined
                ? t`Removed the default agent of ${scopeName}.`
                : t`${agentName} is now the default agent of ${scopeName}.`,
            );
          }}
        />
      ) : null}
      {dialog?.kind === "moveScope" ? (
        <MoveScopeDialog
          key={dialog.scope.id}
          scope={dialog.scope}
          scopes={scopeList}
          onClose={close}
          onMoved={(parent) => {
            const name = dialog.scope.name;
            close();
            setNotice(t`Moved ${name} under ${parent}.`);
            goTo(dialog.scope);
            focusLater("#scope-heading");
          }}
        />
      ) : null}
      {dialog?.kind === "move" ? (
        <MoveAgentDialog
          key={dialog.agent.id}
          agent={dialog.agent}
          scopes={scopeList}
          onClose={close}
          onMoved={(agentName, scopeName) => {
            setNotice(t`Moved ${agentName} to ${scopeName}.`);
            focusLater("#scope-heading");
          }}
        />
      ) : null}
    </Page>
  );
}
