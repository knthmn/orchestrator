import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { DeleteScopeDialog } from "./-scopes/DeleteScopeDialog";
import { MoveAgentDialog } from "./-scopes/MoveAgentDialog";
import { ScopeDialog } from "./-scopes/ScopeDialog";

export const Route = createFileRoute("/_authenticated/settings/scopes")({
  component: ScopesPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Scopes`) }] }),
});

type OpenDialog =
  | { kind: "new"; parent: ScopeDto }
  | { kind: "rename" | "delete"; scope: ScopeDto }
  | { kind: "move"; agent: AgentDto }
  | undefined;

type Actions = {
  onScope: (kind: "new" | "rename" | "delete", scope: ScopeDto) => void;
  onMove: (agent: AgentDto) => void;
};

function ScopesPage() {
  const { t } = useLingui();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const [dialog, setDialog] = useState<OpenDialog>();
  const [notice, setNotice] = useState("");
  const scopeList = scopes.data?.scopes ?? [];
  const agentList = agents.data?.agents ?? [];
  const root = scopeList.find((scope) => scope.parentId === null);

  const close = () => {
    setDialog(undefined);
  };
  const focusLater = (selector: string) => {
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(selector)?.focus();
    });
  };
  const actions: Actions = {
    onScope: (kind, scope) => {
      setNotice("");
      setDialog(kind === "new" ? { kind, parent: scope } : { kind, scope });
    },
    onMove: (agent) => {
      setNotice("");
      setDialog({ kind: "move", agent });
    },
  };

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle>
          <h2>
            <Trans>Scopes</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Scopes form a tree, such as teams and projects in an organization.
            Every agent belongs to one scope. The lead creates agents only in
            its own scope or below.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent>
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
          <ul>
            <ScopeItem
              scope={root}
              scopes={scopeList}
              agents={agentList}
              actions={actions}
            />
          </ul>
        )}
      </CardContent>

      {dialog?.kind === "new" ? (
        <ScopeDialog
          parent={dialog.parent}
          onClose={close}
          onSaved={(saved) => {
            const name = saved.name;
            setNotice(t`Created the scope ${name}.`);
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
          onClose={close}
          onDeleted={(name) => {
            const parentId = dialog.scope.parentId ?? "";
            close();
            setNotice(t`Deleted the scope ${name}.`);
            focusLater(`[data-scope-actions="${parentId}"]`);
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
            focusLater(`[data-move-agent="${dialog.agent.id}"]`);
          }}
        />
      ) : null}
    </Card>
  );
}

function ScopeItem({
  scope,
  scopes,
  agents,
  actions,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
  actions: Actions;
}) {
  const { t } = useLingui();
  const name = scope.name;
  const children = scopes
    .filter((child) => child.parentId === scope.id)
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const members = agents.filter((agent) => agent.scopeId === scope.id);

  return (
    <li className="space-y-2 py-2">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <span className="font-medium break-words">{name}</span>{" "}
          <span className="text-sm text-muted-foreground">@{scope.slug}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              actions.onScope("new", scope);
            }}
          >
            <PlusIcon aria-hidden />
            <Trans>Add scope</Trans>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t`Actions for ${name}`}
                  data-scope-actions={scope.id}
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => {
                  actions.onScope("rename", scope);
                }}
              >
                <Trans>Rename</Trans>
              </DropdownMenuItem>
              {scope.parentId === null ? null : (
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => {
                    actions.onScope("delete", scope);
                  }}
                >
                  <Trans>Delete scope</Trans>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {members.length === 0 ? null : (
        <ul
          aria-label={t`Agents in ${name}`}
          className="divide-y rounded-md border"
        >
          {members.map((agent) => (
            <AgentItem key={agent.id} agent={agent} actions={actions} />
          ))}
        </ul>
      )}
      {children.length === 0 ? null : (
        <ul className="border-l pl-4">
          {children.map((child) => (
            <ScopeItem
              key={child.id}
              scope={child}
              scopes={scopes}
              agents={agents}
              actions={actions}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function AgentItem({ agent, actions }: { agent: AgentDto; actions: Actions }) {
  const { t } = useLingui();
  const name = agent.name;
  return (
    <li className="flex items-center justify-between gap-4 px-3 py-2">
      <div className="min-w-0 text-sm">
        <span className="break-words">{name}</span>{" "}
        <span className="text-muted-foreground">
          @{agent.slug}
          {agent.archivedAt === null ? null : (
            <>
              {" · "}
              <Trans>Archived</Trans>
            </>
          )}
        </span>
      </div>
      {agent.isLead ? null : (
        <Button
          variant="ghost"
          size="sm"
          aria-label={t`Move ${name}`}
          data-move-agent={agent.id}
          onClick={() => {
            actions.onMove(agent);
          }}
        >
          <Trans>Move</Trans>
        </Button>
      )}
    </li>
  );
}
