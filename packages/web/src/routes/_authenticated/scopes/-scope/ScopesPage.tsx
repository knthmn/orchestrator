import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";

import { Page, PageHeader } from "@/components/page/Page";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { DefaultAgentDialog } from "./DefaultAgentDialog";
import { DeleteScopeDialog } from "./DeleteScopeDialog";
import { InstructionsDialog } from "./InstructionsDialog";
import { MoveAgentDialog } from "./MoveAgentDialog";
import { ScopeDetail } from "./ScopeDetail";
import { ScopeDialog } from "./ScopeDialog";
import type { ScopesSearchParams } from "./scopesSearch";
import { ScopeTree } from "./ScopeTree";

export type ScopeDialogState =
  | { kind: "new"; parent: ScopeDto }
  | {
      kind: "rename" | "delete" | "default" | "instructions";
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
      search,
    });
  };

  return (
    <Page className="max-w-7xl">
      <PageHeader
        title={<Trans>Scopes</Trans>}
        description={
          <Trans>
            Scopes form a tree, such as teams and projects. Every agent belongs
            to one scope. Messages addressed to a scope reach its default agent,
            or the one of the scope above. Agents see the secrets, skills,
            memory and integrations of their scope and the scopes above it.
          </Trans>
        }
      />
      <p role="status" className="sr-only">
        {notice}
      </p>
      {scopes.isPending || agents.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading scopes…</Trans>
        </p>
      ) : scopes.isError || agents.isError || root === undefined ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The scopes could not be loaded. Reload the page.</Trans>
        </p>
      ) : (
        <div className="grid gap-6 md:grid-cols-[16rem_minmax(0,1fr)]">
          <div className={cn(slug !== undefined && "max-md:hidden")}>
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
              slug === undefined && "max-md:hidden",
            )}
          >
            <Link
              to="/scopes"
              search={{ ...search, historyPage: undefined }}
              className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:hidden"
            >
              <ArrowLeftIcon aria-hidden className="size-4" />
              <Trans>All scopes</Trans>
            </Link>
            {selected === undefined ? (
              <div role="alert" className="space-y-2 text-sm">
                <p>
                  <Trans>No scope has the slug {slug}.</Trans>
                </p>
                <Link
                  to="/scopes"
                  search={{ ...search, historyPage: undefined }}
                  className="underline underline-offset-4"
                >
                  <Trans>Open the root scope</Trans>
                </Link>
              </div>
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
      {dialog?.kind === "rename" ? (
        <ScopeDialog
          key={dialog.scope.id}
          scope={dialog.scope}
          onClose={close}
          onSaved={(saved) => {
            const name = saved.name;
            setNotice(t`Renamed the scope to ${name}.`);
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
            focusLater("[data-scope-heading]");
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
      {dialog?.kind === "move" ? (
        <MoveAgentDialog
          key={dialog.agent.id}
          agent={dialog.agent}
          scopes={scopeList}
          onClose={close}
          onMoved={(agentName, scopeName) => {
            setNotice(t`Moved ${agentName} to ${scopeName}.`);
            focusLater("[data-scope-heading]");
          }}
        />
      ) : null}
    </Page>
  );
}
