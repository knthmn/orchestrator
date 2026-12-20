import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { AgentAvatarById } from "@/components/agent/AgentAvatar";
import { AgentName, useAgentLabels } from "@/components/agent/AgentName";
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

import { managersOf } from "./scopeDetails";
import { ScopeHistory } from "./ScopeHistory";
import { ScopeInstructions, TrustPolicy } from "./ScopeInstructions";
import { ScopeResources } from "./ScopeResources";
import type { AgentNotice, ScopeDialogState } from "./ScopesPage";
import type { ScopesSearchParams } from "./scopesSearch";

export function ScopeDetail({
  scope,
  canDelete,
  agents,
  list,
  search,
  onDialog,
  onNotice,
}: {
  scope: ScopeDto;
  canDelete: boolean;
  agents: AgentDto[];
  list: AgentListDto | undefined;
  search: ScopesSearchParams;
  onDialog: (dialog: ScopeDialogState) => void;
  onNotice: (notice: AgentNotice) => void;
}) {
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
        menu={
          <>
            <DropdownMenuItem
              onClick={() => {
                onDialog({ kind: "edit", scope });
              }}
            >
              <Trans>Rename or change color</Trans>
            </DropdownMenuItem>
            {canDelete ? (
              <DropdownMenuItem
                className="text-destructive"
                onClick={() => {
                  onDialog({ kind: "delete", scope });
                }}
              >
                <Trans>Delete scope</Trans>
              </DropdownMenuItem>
            ) : null}
          </>
        }
      />
      <div>
        <Summary scope={scope} agents={agents} />
      </div>
      <AgentsSection
        scope={scope}
        agents={agents}
        list={list}
        search={search}
        onDialog={onDialog}
        onNotice={onNotice}
      />
      <ScopeResources scope={scope} />
      <ScopeInstructions
        scope={scope}
        search={scopeSearch}
        onDialog={onDialog}
      />
      <TrustPolicy scope={scope} onDialog={onDialog} />
      <ScopeHistory scope={scope} search={search} />
    </div>
  );
}

function Summary({ scope, agents }: { scope: ScopeDto; agents: AgentDto[] }) {
  const { t } = useLingui();
  const { label } = useAgentLabels();
  const managers = managersOf(scope.id, agents);
  return (
    <Facts>
      <Fact label={<Trans>Managers</Trans>}>
        {managers.length === 0 ? (
          <span className="text-muted-foreground">
            <Trans>No manager</Trans>
          </span>
        ) : (
          <RelatedRecordsSummary
            title={t`Managers`}
            maxVisible={0}
            summary={
              <Plural
                value={managers.length}
                one="# manager"
                other="# managers"
              />
            }
            items={managers.map((agent) => ({
              id: agent.id,
              label: label(agent.id),
              content: (
                <AgentName name={agent.name} scopeName={scope.name} wrap />
              ),
              link: { to: "/agents/$agentId", params: { agentId: agent.id } },
            }))}
          />
        )}
      </Fact>
    </Facts>
  );
}

function AgentsSection({
  scope,
  agents,
  list,
  search,
  onDialog,
  onNotice,
}: {
  scope: ScopeDto;
  agents: AgentDto[];
  list: AgentListDto | undefined;
  search: ScopesSearchParams;
  onDialog: (dialog: ScopeDialogState) => void;
  onNotice: (notice: AgentNotice) => void;
}) {
  const { t } = useLingui();
  const { label } = useAgentLabels();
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
            <Trans>Open in Agents</Trans>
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
                name={label(agent.id)}
                scopeName={scopeName}
                poolName={poolNames.get(agent.poolId) ?? t`Pool unavailable`}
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
  name,
  scopeName,
  state,
  onDialog,
  onNotice,
  poolName,
}: {
  name: string;
  scopeName: string;
  poolName: string;
  agent: AgentDto;
  state: "working" | "failed" | "idle" | "archived";
  onDialog: (dialog: ScopeDialogState) => void;
  onNotice: (notice: AgentNotice) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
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
        onNotice({
          agentId: saved.id,
          kind: saved.managesScope ? "granted" : "revoked",
        });
      },
    }),
  );
  const stateLabel = {
    working: t`Working`,
    failed: t`Failed`,
    idle: t`Idle`,
    archived: t`Archived`,
  }[state];
  const failed = toggle.isError;

  return (
    <li className="py-3 text-sm">
      <div className="flex items-start gap-3">
        <AgentAvatarById agentId={agent.id} size={32} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              to="/agents/$agentId"
              params={{ agentId: agent.id }}
              className="max-w-full min-w-0 underline-offset-4 hover:underline"
            >
              <AgentName name={agent.name} scopeName={scopeName} stacked />
            </Link>
            {agent.managesScope ? (
              <span className="text-xs text-muted-foreground">
                <Trans>Manager</Trans>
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
                isPending={toggle.isPending}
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
            <DropdownMenuItem
              onClick={() => {
                onDialog({ kind: "move", agentId: agent.id });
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
            if (toggle.variables !== undefined) toggle.mutate(toggle.variables);
          }}
          isRetrying={toggle.isPending}
        />
      ) : null}
    </li>
  );
}
