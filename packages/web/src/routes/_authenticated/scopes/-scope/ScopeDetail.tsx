import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { AgentAvatarById } from "@/components/agent/AgentAvatar";
import { Facts, Fact } from "@/components/page/Facts";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { RelatedRecordsSummary } from "@/components/page/RelatedRecordsSummary";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AgentDto, AgentListDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { effectiveDefault, isWithin } from "@/lib/scopeTree";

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
  const path = scopePath(scopes, scope.id);
  const name = scope.name;
  const scopeSearch = { ...search, historyPage: undefined };
  return (
    <div className="space-y-6">
      <PageHeader
        className="max-sm:[&>div:first-child]:basis-full"
        title={
          <span className="inline-flex items-start gap-2">
            <ScopeDot color={scope.color} className="mt-2.5 shrink-0" />
            {name}
          </span>
        }
        identifier={`@${scope.slug}`}
        headingProps={{ tabIndex: -1, id: "scope-heading" }}
        above={
          path.length === 0 ? undefined : (
            <nav aria-label={t`Path to ${name}`} className="mb-2">
              <ol className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                {path.map((item) => (
                  <li key={item.id} className="inline-flex items-center gap-1">
                    <Link
                      to="/scopes/$scope"
                      params={{ scope: item.slug }}
                      search={scopeSearch}
                      className="hover:underline"
                    >
                      {item.name}
                    </Link>
                    <ChevronRightIcon aria-hidden className="size-3" />
                  </li>
                ))}
              </ol>
            </nav>
          )
        }
        actions={
          <Button
            onClick={() => {
              onDialog({ kind: "new", parent: scope });
            }}
          >
            <PlusIcon aria-hidden />
            <Trans>Add scope</Trans>
          </Button>
        }
        menu={
          <>
            <DropdownMenuItem
              onClick={() => {
                onDialog({ kind: "edit", scope });
              }}
            >
              <Trans>Rename or change color</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                onDialog({ kind: "default", scope });
              }}
            >
              <Trans>Set default agent</Trans>
            </DropdownMenuItem>
            {scope.parentId === null ? null : (
              <DropdownMenuItem
                className="text-destructive"
                onClick={() => {
                  onDialog({ kind: "delete", scope });
                }}
              >
                <Trans>Delete scope</Trans>
              </DropdownMenuItem>
            )}
          </>
        }
      />
      <div>
        <Summary scope={scope} scopes={scopes} agents={agents} />
      </div>
      <AgentsSection
        scope={scope}
        scopes={scopes}
        agents={agents}
        list={list}
        search={search}
        onDialog={onDialog}
        onNotice={onNotice}
      />
      <ScopeResources scope={scope} scopes={scopes} agents={agents} />
      <ScopeInstructions
        scope={scope}
        scopes={scopes}
        search={scopeSearch}
        onDialog={onDialog}
      />
      <ScopeHistory scope={scope} search={search} />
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
  const { t } = useLingui();
  const inherited = effectiveDefault(scopes, scope.id);
  const defaultAgent = agents.find((agent) => agent.id === inherited?.agentId);
  const from = inherited?.from;
  const fromName = from?.name ?? "";
  const parent = scopes.find((item) => item.id === scope.parentId);
  const managers = managersOf(scopes, scope.id, agents);
  return (
    <Facts>
      <Fact label={<Trans>Default agent</Trans>}>
        {defaultAgent === undefined ? (
          <Trans>No default agent</Trans>
        ) : (
          <>
            <AgentLink agent={defaultAgent} />
            {from === undefined || from.id === scope.id ? null : (
              <span className="block text-xs text-muted-foreground">
                <Trans>
                  inherited from{" "}
                  <Link to="/scopes/$scope" params={{ scope: from.slug }}>
                    {fromName}
                  </Link>
                </Trans>
              </span>
            )}
          </>
        )}
      </Fact>
      <Fact label={<Trans>Managers</Trans>}>
        {managers.length === 0 ? (
          <span className="text-muted-foreground">
            <Trans>No manager</Trans>
          </span>
        ) : managers.length > 2 ? (
          <RelatedRecordsSummary
            title={t`Managers`}
            items={managers.map((agent) => {
              const owner = scopes.find((item) => item.id === agent.scopeId);
              return {
                id: agent.id,
                label: agent.name,
                link: { to: "/agents/$agentId", params: { agentId: agent.id } },
                group:
                  owner === undefined
                    ? undefined
                    : {
                        id: owner.id,
                        label: (
                          <Link
                            to="/scopes/$scope"
                            params={{ scope: owner.slug }}
                          >
                            {owner.name}
                          </Link>
                        ),
                        searchText: owner.name,
                      },
              };
            })}
          />
        ) : (
          <ul className="space-y-1">
            {managers.map((agent) => {
              const owner = scopes.find((item) => item.id === agent.scopeId);
              const ownerName = owner?.name ?? "";
              return (
                <li key={agent.id}>
                  <AgentLink agent={agent} />
                  {owner === undefined || owner.id === scope.id ? null : (
                    <span className="ms-1 text-xs text-muted-foreground">
                      <Trans>
                        from{" "}
                        <Link
                          to="/scopes/$scope"
                          params={{ scope: owner.slug }}
                        >
                          {ownerName}
                        </Link>
                      </Trans>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Fact>
      <Fact label={<Trans>Parent</Trans>}>
        {parent === undefined ? (
          <span className="text-muted-foreground">
            <Trans>Root scope</Trans>
          </span>
        ) : (
          <Link
            to="/scopes/$scope"
            params={{ scope: parent.slug }}
            className="hover:underline"
          >
            {parent.name}
          </Link>
        )}
      </Fact>
    </Facts>
  );
}

function AgentLink({ agent }: { agent: AgentDto }) {
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId: agent.id }}
      className="max-w-full min-w-0 font-medium [overflow-wrap:anywhere] underline-offset-4 hover:underline"
    >
      {agent.name}
    </Link>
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
  const [expanded, setExpanded] = useState(false);
  const pools = useQuery(orpc.modelPools.list.queryOptions());
  const poolNames = new Map(
    pools.data?.pools.map((pool) => [pool.id, pool.name]),
  );
  const members = agents
    .filter((agent) => agent.scopeId === scope.id)
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const active = members.filter((agent) => agent.archivedAt === null);
  const archivedCount = members.length - active.length;
  const shown = search.archived === true ? members : active;
  const hidden = Math.max(0, shown.length - 5);
  const branch = agents.filter(
    (agent) =>
      agent.archivedAt === null && isWithin(scopes, agent.scopeId, scope.id),
  ).length;
  const activity = new Map(list?.activity.map((item) => [item.agentId, item]));
  const scopeName = scope.name;
  return (
    <div id="scope-agents" className="scroll-mt-4">
      <Section
        title={<Trans>Agents</Trans>}
        count={shown.length}
        action={
          <Link
            to="/agents"
            search={{ scope: scope.slug }}
            className="text-sm hover:underline"
          >
            <Trans>Agents here and below ({branch})</Trans>
          </Link>
        }
      >
        {pools.isError ? (
          <ErrorState
            message={<Trans>Could not load model pools.</Trans>}
            onRetry={() => {
              void pools.refetch();
            }}
            isRetrying={pools.isFetching}
          />
        ) : null}
        {pools.isPending ? (
          <SkeletonRows label={t`Loading agents`} />
        ) : shown.length === 0 ? (
          <EmptyState
            title={<Trans>No agents in this scope.</Trans>}
            action={
              <Button
                variant="outline"
                render={<Link to="/agents" search={{ scope: scope.slug }} />}
              >
                <Trans>Open Agents</Trans>
              </Button>
            }
          />
        ) : (
          <ul
            aria-label={t`Agents in ${scopeName}`}
            className="divide-y border-y"
          >
            {(expanded ? shown : shown.slice(0, 5)).map((agent) => (
              <AgentRow
                key={agent.id}
                agent={agent}
                poolName={poolNames.get(agent.poolId) ?? t`Pool unavailable`}
                scope={scope}
                isDefault={scope.defaultAgentId === agent.id}
                state={
                  agent.archivedAt !== null
                    ? "archived"
                    : activity.get(agent.id)?.working === true
                      ? "working"
                      : activity.get(agent.id)?.failed === true
                        ? "failed"
                        : "idle"
                }
                onDialog={onDialog}
                onNotice={onNotice}
              />
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {hidden > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setExpanded((value) => !value);
              }}
            >
              {expanded ? (
                <Trans>Show fewer</Trans>
              ) : (
                <Trans>Show {hidden} more</Trans>
              )}
            </Button>
          ) : null}
          {archivedCount === 0 ? null : (
            <Link
              to="."
              search={{
                ...search,
                archived: search.archived === true ? undefined : true,
              }}
              replace
              className="text-sm text-muted-foreground hover:underline"
            >
              {search.archived === true ? (
                <Trans>Hide archived agents ({archivedCount})</Trans>
              ) : (
                <Trans>Show archived agents ({archivedCount})</Trans>
              )}
            </Link>
          )}
        </div>
      </Section>
    </div>
  );
}

function AgentRow({
  agent,
  state,
  isDefault,
  scope,
  onDialog,
  onNotice,
  poolName,
}: {
  poolName: string;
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
    <li className="py-3 text-sm">
      <div className="flex items-start gap-3">
        <AgentAvatarById agentId={agent.id} size={32} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <AgentLink agent={agent} />
            {agent.managesScope ? (
              <span className="text-xs text-muted-foreground">
                <Trans>Manager</Trans>
              </span>
            ) : null}
            {isDefault ? (
              <span className="text-xs text-muted-foreground">
                <Trans>Default</Trans>
              </span>
            ) : null}
          </p>
          {agent.role === "" ? null : (
            <p className="text-xs break-words text-muted-foreground">
              {agent.role}
            </p>
          )}
          <p className="mt-1 text-xs break-words text-muted-foreground">
            <Trans>Pool</Trans> {poolName}
          </p>
        </div>
        <StateIndicator
          state={
            state === "working"
              ? "working"
              : state === "failed"
                ? "failed"
                : "quiet"
          }
        >
          {stateLabel}
        </StateIndicator>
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
      </div>
      {failed ? (
        <ErrorState
          message={<Trans>The change could not be saved.</Trans>}
          onRetry={() => {
            if (toggle.isError && toggle.variables !== undefined)
              toggle.mutate(toggle.variables);
            if (makeDefault.isError && makeDefault.variables !== undefined)
              makeDefault.mutate(makeDefault.variables);
          }}
          isRetrying={toggle.isPending || makeDefault.isPending}
        />
      ) : null}
    </li>
  );
}
