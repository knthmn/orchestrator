import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, EllipsisIcon, PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AgentDto, AgentListDto } from "@/definitions/agent.defn";
import type { ScopeContentsDto, ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { effectiveDefault, isWithin } from "@/lib/scopeTree";

import { Badge, Section } from "./parts";
import { managersOf, scopePath } from "./scopeDetails";
import { ScopeHistory } from "./ScopeHistory";
import { ScopeInstructions } from "./ScopeInstructions";
import { ScopeResources } from "./ScopeResources";
import type { ScopeDialogState } from "./ScopesPage";
import type { ScopesSearchParams } from "./scopesSearch";

export function ScopeDetail({
  scope,
  scopes,
  agents,
  list,
  search,
  onDialog,
  onNotice,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
  list: AgentListDto | undefined;
  search: ScopesSearchParams;
  onDialog: (dialog: ScopeDialogState) => void;
  onNotice: (notice: string) => void;
}) {
  const { t } = useLingui();
  const contents = useQuery({
    ...orpc.scopes.contents.queryOptions(),
    refetchOnMount: "always",
  });
  const counts = contents.data?.scopes.find(
    (item) => item.scopeId === scope.id,
  );
  const name = scope.name;
  const path = scopePath(scopes, scope.id);
  const isRoot = scope.parentId === null;

  return (
    <div className="space-y-4">
      <header className="space-y-2">
        {path.length === 0 ? null : (
          <nav aria-label={t`Path to ${name}`}>
            <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
              {path.map((item) => (
                <li key={item.id} className="inline-flex items-center gap-1">
                  <Link
                    to="/scopes/$scope"
                    params={{ scope: item.slug }}
                    search={{ ...search, historyPage: undefined }}
                    className="underline-offset-4 hover:text-foreground hover:underline"
                  >
                    {item.name}
                  </Link>
                  <ChevronRightIcon aria-hidden className="size-3.5" />
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              tabIndex={-1}
              data-scope-heading
              className="text-xl font-semibold tracking-tight break-words outline-none"
            >
              {name}
            </h2>
            <p className="text-sm text-muted-foreground">@{scope.slug}</p>
          </div>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onDialog({ kind: "new", parent: scope });
              }}
            >
              <PlusIcon aria-hidden />
              <Trans>Add scope below</Trans>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onDialog({ kind: "rename", scope });
              }}
            >
              <Trans>Rename</Trans>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onDialog({ kind: "default", scope });
              }}
            >
              <Trans>Set default agent</Trans>
            </Button>
            {isRoot ? null : (
              <Button
                variant="outline"
                size="sm"
                className="text-destructive"
                onClick={() => {
                  onDialog({ kind: "delete", scope });
                }}
              >
                <Trans>Delete scope</Trans>
              </Button>
            )}
          </div>
        </div>
      </header>

      <Summary scope={scope} scopes={scopes} agents={agents} />
      <ScopeInstructions
        scope={scope}
        scopes={scopes}
        search={{ ...search, historyPage: undefined }}
        onDialog={onDialog}
      />
      <Counts
        scope={scope}
        scopes={scopes}
        agents={agents}
        counts={counts}
        failed={contents.isError}
      />
      <AgentsSection
        scope={scope}
        scopes={scopes}
        agents={agents}
        list={list}
        search={{ ...search, historyPage: undefined }}
        onDialog={onDialog}
        onNotice={onNotice}
      />
      <ScopeHistory scope={scope} search={search} />
      <ScopeResources
        scope={scope}
        scopes={scopes}
        agents={agents}
        contents={contents.data?.scopes}
        contentsFailed={contents.isError}
      />
    </div>
  );
}

function Summary({
  scope,
  scopes,
  agents,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
}) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const inherited = effectiveDefault(scopes, scope.id);
  const defaultAgent =
    inherited === undefined ? undefined : byId.get(inherited.agentId);
  const fromName = inherited?.from.name ?? "";
  const slug = scope.slug;
  const managers = managersOf(scopes, scope.id, agents);
  const scopeNames = new Map(scopes.map((item) => [item.id, item.name]));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1 rounded-xl p-4 text-sm ring-1 ring-foreground/10">
        <h3 className="text-xs font-medium text-muted-foreground uppercase">
          <Trans>Default agent</Trans>
        </h3>
        {defaultAgent === undefined ? (
          <p>
            <Trans>No default agent</Trans>
          </p>
        ) : (
          <p className="break-words">
            <AgentLink agent={defaultAgent} />{" "}
            {inherited?.from.id === scope.id ? null : (
              <span className="text-muted-foreground">
                <Trans>from {fromName}</Trans>
              </span>
            )}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          <Trans>
            Messages to @{slug} and events on unowned objects of its
            integrations reach it.
          </Trans>
        </p>
      </div>
      <div className="space-y-1 rounded-xl p-4 text-sm ring-1 ring-foreground/10">
        <h3 className="text-xs font-medium text-muted-foreground uppercase">
          <Trans>Managers</Trans>
        </h3>
        {managers.length === 0 ? (
          <p className="text-muted-foreground">
            <Trans>
              No agent manages this scope. Allow an agent of this scope or a
              scope above to manage it.
            </Trans>
          </p>
        ) : (
          <ul className="space-y-0.5">
            {managers.map((agent) => {
              const from = scopeNames.get(agent.scopeId) ?? "";
              return (
                <li key={agent.id} className="break-words">
                  <AgentLink agent={agent} />{" "}
                  {agent.scopeId === scope.id ? null : (
                    <span className="text-muted-foreground">
                      <Trans>from {from}</Trans>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function AgentLink({ agent }: { agent: AgentDto }) {
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId: agent.id }}
      className="font-medium underline-offset-4 hover:underline"
    >
      {agent.name}
    </Link>
  );
}

function Counts({
  scope,
  scopes,
  agents,
  counts,
  failed,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
  counts: ScopeContentsDto | undefined;
  failed: boolean;
}) {
  const { t } = useLingui();
  const below = scopes.filter((item) => item.parentId === scope.id).length;
  const active = agents.filter(
    (agent) => agent.scopeId === scope.id && agent.archivedAt === null,
  ).length;
  const memory =
    counts === undefined
      ? undefined
      : Object.values(counts.memory).reduce((sum, value) => sum + value, 0);
  const items: {
    label: string;
    value: number | undefined;
    href?: string;
  }[] = [
    { label: t`Agents`, value: active, href: "#scope-agents" },
    { label: t`Scopes below`, value: below },
    { label: t`Secrets`, value: counts?.secrets, href: "#scope-secrets" },
    { label: t`Skills`, value: counts?.skills, href: "#scope-skills" },
    { label: t`Memory entries`, value: memory, href: "#scope-memory" },
    { label: t`Triggers`, value: counts?.triggers, href: "#scope-triggers" },
    {
      label: t`Integrations`,
      value: counts?.integrations,
      href: "#scope-integrations",
    },
  ];
  if (failed) {
    return (
      <p role="alert" className="text-sm text-destructive">
        <Trans>
          The contents of the scope could not be loaded. Reload the page.
        </Trans>
      </p>
    );
  }
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {items.map((item) => (
        <li key={item.label}>
          {item.href === undefined ? (
            <span className="block rounded-lg px-3 py-2 ring-1 ring-foreground/10">
              <CountText value={item.value} label={item.label} />
            </span>
          ) : (
            <a
              href={item.href}
              className="block rounded-lg px-3 py-2 ring-1 ring-foreground/10 hover:bg-muted"
            >
              <CountText value={item.value} label={item.label} />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function CountText({
  value,
  label,
}: {
  value: number | undefined;
  label: string;
}) {
  return (
    <>
      <span className="block text-lg font-semibold tabular-nums">
        {value ?? "–"}
      </span>
      <span className="block text-xs text-muted-foreground">{label}</span>
    </>
  );
}

function AgentsSection({
  scope,
  scopes,
  agents,
  list,
  search,
  onDialog,
  onNotice,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
  list: AgentListDto | undefined;
  search: ScopesSearchParams;
  onDialog: (dialog: ScopeDialogState) => void;
  onNotice: (notice: string) => void;
}) {
  const { t } = useLingui();
  const showArchived = search.archived === true;
  const members = agents
    .filter((agent) => agent.scopeId === scope.id)
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const active = members.filter((agent) => agent.archivedAt === null);
  const archivedCount = members.length - active.length;
  const shown = showArchived ? members : active;
  const branch = agents.filter(
    (agent) =>
      agent.archivedAt === null && isWithin(scopes, agent.scopeId, scope.id),
  ).length;
  const activity = new Map(
    (list?.activity ?? []).map((item) => [item.agentId, item]),
  );
  const slug = scope.slug;
  const scopeName = scope.name;

  return (
    <Section
      id="scope-agents"
      title={<Trans>Agents</Trans>}
      link={
        <Link
          to="/agents"
          search={{ scope: slug }}
          className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          <Trans>Agents here and below ({branch})</Trans>
        </Link>
      }
    >
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No agents in this scope. Create one on the Agents page, or move one
            here.
          </Trans>
        </p>
      ) : (
        <ul
          aria-label={t`Agents in ${scopeName}`}
          className="divide-y rounded-md border"
        >
          {shown.map((agent) => {
            const state =
              agent.archivedAt !== null
                ? "archived"
                : activity.get(agent.id)?.working === true
                  ? "working"
                  : activity.get(agent.id)?.failed === true
                    ? "failed"
                    : "idle";
            return (
              <AgentRow
                key={agent.id}
                agent={agent}
                state={state}
                isDefault={scope.defaultAgentId === agent.id}
                onDialog={onDialog}
                onNotice={onNotice}
                scope={scope}
              />
            );
          })}
        </ul>
      )}
      {archivedCount === 0 ? null : (
        <Link
          to="."
          search={{ ...search, archived: showArchived ? undefined : true }}
          replace
          className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {showArchived ? (
            <Trans>Hide archived agents ({archivedCount})</Trans>
          ) : (
            <Trans>Show archived agents ({archivedCount})</Trans>
          )}
        </Link>
      )}
    </Section>
  );
}

function AgentRow({
  agent,
  state,
  isDefault,
  scope,
  onDialog,
  onNotice,
}: {
  agent: AgentDto;
  state: "working" | "failed" | "idle" | "archived";
  isDefault: boolean;
  scope: ScopeDto;
  onDialog: (dialog: ScopeDialogState) => void;
  onNotice: (notice: string) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const name = agent.name;
  const scopeName = scope.name;
  const archived = agent.archivedAt !== null;
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.agents.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.scopes.key() }),
    ]);
  };
  const toggle = useMutation(
    orpc.agents.setManagesScope.mutationOptions({
      onSuccess: async (saved) => {
        await refresh();
        onNotice(
          saved.managesScope
            ? t`${name} now manages its scope.`
            : t`${name} no longer manages its scope.`,
        );
      },
    }),
  );
  const makeDefault = useMutation(
    orpc.scopes.setDefaultAgent.mutationOptions({
      onSuccess: async () => {
        await refresh();
        onNotice(t`${name} is now the default agent of ${scopeName}.`);
      },
    }),
  );
  const stateLabel = {
    working: t`Working`,
    failed: t`Failed`,
    idle: t`Idle`,
    archived: t`Archived`,
  }[state];
  const failed = toggle.isError || makeDefault.isError;

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-1.5">
          <AgentLink agent={agent} />
          {agent.managesScope ? (
            <Badge tone="primary">{t`Manager`}</Badge>
          ) : null}
          {isDefault ? <Badge tone="primary">{t`Default`}</Badge> : null}
          <Badge
            tone={
              state === "working"
                ? "success"
                : state === "failed"
                  ? "destructive"
                  : "muted"
            }
          >
            {stateLabel}
          </Badge>
        </p>
        {agent.role === "" ? null : (
          <p className="text-xs break-words text-muted-foreground">
            {agent.role}
          </p>
        )}
        {failed ? (
          <p role="alert" className="text-xs text-destructive">
            <Trans>The change could not be saved. Try again.</Trans>
          </p>
        ) : null}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Actions for ${name}`}
              isPending={toggle.isPending || makeDefault.isPending}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem
            render={
              <Link to="/agents/$agentId" params={{ agentId: agent.id }} />
            }
          >
            <Trans>Open desk</Trans>
          </DropdownMenuItem>
          {archived ? null : (
            <DropdownMenuItem
              onClick={() => {
                toggle.mutate({
                  agentId: agent.id,
                  managesScope: !agent.managesScope,
                });
              }}
            >
              {agent.managesScope ? (
                <Trans>Stop managing scope</Trans>
              ) : (
                <Trans>Allow managing scope</Trans>
              )}
            </DropdownMenuItem>
          )}
          {archived || isDefault ? null : (
            <DropdownMenuItem
              onClick={() => {
                makeDefault.mutate({ scopeId: scope.id, agentId: agent.id });
              }}
            >
              <Trans>Make default agent</Trans>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => {
              onDialog({ kind: "move", agent });
            }}
          >
            <Trans>Move to scope…</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
