import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch } from "@/components/page/ListToolbar";
import { Section } from "@/components/page/Section";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  COMMAND_KINDS,
  type IntegrationDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { scopeTree } from "@/lib/scopeTree";

import { AccessDialog, type AccessEdit } from "./AccessDialog";
import { commandGrantSources, scopeLineageReader } from "./commandGrantSources";
import { effectiveConnectionScopes } from "./effectiveConnectionScopes";

const pageSize = 10;

type Agent = NonNullable<IntegrationDto["agent"]>;
function AgentLink({ agent }: { agent: Agent }) {
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId: agent.id }}
      className="underline underline-offset-2"
    >
      {agent.name}
    </Link>
  );
}

function NativeAccess({
  integration,
  scope,
  owner,
  instead,
  effective,
}: {
  integration: IntegrationDto;
  scope: ScopeDto;
  owner: ScopeDto | undefined;
  instead: IntegrationDto | undefined;
  effective: boolean;
}) {
  const insteadName = instead?.name;
  if (
    !effective &&
    instead &&
    instead.scopeId !== scope.id &&
    !instead.includeDescendants
  )
    return (
      <Trans>
        Native tools not available here.{" "}
        <Link
          className="underline underline-offset-2"
          to="/settings/integrations/$integrationId"
          params={{ integrationId: instead.id }}
        >
          {insteadName}
        </Link>{" "}
        is local-only.
      </Trans>
    );
  if (!effective && instead)
    return (
      <Trans>
        Uses{" "}
        <Link
          className="underline underline-offset-2"
          to="/settings/integrations/$integrationId"
          params={{ integrationId: instead.id }}
        >
          {insteadName}
        </Link>{" "}
        instead
      </Trans>
    );
  if (!effective) return <Trans>Native tools not available here</Trans>;
  if (integration.agent)
    return (
      <Trans>
        Native tools only for <AgentLink agent={integration.agent} />
      </Trans>
    );
  if (scope.id === integration.scopeId)
    return <Trans>Native tools granted here</Trans>;
  return (
    <Trans>
      Native tools inherited from <ScopeLink scope={owner} />
    </Trans>
  );
}

function GrantSources({
  scope,
  sources,
  effective,
  descendantTarget,
  includeDescendants,
}: {
  scope: ScopeDto;
  sources: readonly ScopeDto[];
  effective: boolean;
  descendantTarget: boolean;
  includeDescendants: boolean;
}) {
  const direct = sources.some((source) => source.id === scope.id);
  const ancestors = sources.filter((source) => source.id !== scope.id);
  if (!effective && !descendantTarget && direct)
    return <Trans>Inactive grant</Trans>;
  if (sources.length === 0 || (!effective && !descendantTarget))
    return <Trans>Not granted</Trans>;
  return (
    <>
      {direct ? (
        <p>
          {effective ? (
            includeDescendants ? (
              <Trans>Direct · includes child scopes</Trans>
            ) : (
              <Trans>Direct · this scope only</Trans>
            )
          ) : includeDescendants ? (
            <Trans>Direct grant for descendants</Trans>
          ) : (
            <Trans>Inactive grant</Trans>
          )}
        </p>
      ) : null}
      {ancestors.map((source) => (
        <p key={source.id}>
          {effective ? (
            <Trans>
              Inherited from <ScopeLink scope={source} />
            </Trans>
          ) : (
            <Trans>
              Descendants inherit from <ScopeLink scope={source} />
            </Trans>
          )}
        </p>
      ))}
    </>
  );
}

export function ScopeAccess({
  integration,
  integrations,
  scopes,
  editable = true,
}: {
  integration: IntegrationDto;
  integrations: IntegrationDto[];
  scopes: ScopeDto[];
  editable?: boolean;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState<AccessEdit>();
  const [conflict, setConflict] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const overrides = integrations.filter(
    (item) => item.kind === integration.kind && item.agent !== null,
  );
  const agents = useQuery({
    ...orpc.agents.list.queryOptions(),
    enabled: overrides.length > 0,
  });
  const owner = scopes.find((scope) => scope.id === integration.scopeId);
  const agentScopes = new Map(
    agents.data?.agents
      .filter((agent) => agent.archivedAt === null)
      .map((agent) => [agent.id, agent.scopeId]),
  );
  const overridesByScope = new Map<
    string,
    { agent: Agent; blocked: boolean }[]
  >();
  let agentChain: string[] = [];
  const lineage = scopeLineageReader(scopes);
  for (const item of overrides) {
    if (!item.agent) continue;
    const current = agentScopes.get(item.agent.id);
    if (!current) continue;
    const chain = lineage(current);
    const ownerIndex = chain.indexOf(item.scopeId);
    if (ownerIndex < 0) continue;
    const blocked = current !== item.scopeId && !item.includeDescendants;
    const agentsHere = overridesByScope.get(current) ?? [];
    agentsHere.push({ agent: item.agent, blocked });
    overridesByScope.set(current, agentsHere);
    if (!blocked && item.id === integration.id)
      agentChain = chain.slice(0, ownerIndex + 1);
  }
  const agentTargets = new Set(agentChain);
  const effective = new Set(
    integration.agent
      ? agentChain.slice(0, 1)
      : effectiveConnectionScopes(integration, integrations, scopes).map(
          (scope) => scope.id,
        ),
  );
  const granted = new Map(
    integration.commandGrants.map((grant) => [grant.scopeId, grant]),
  );
  const tree = scopeTree(scopes);
  const sourceMap = commandGrantSources(tree, integration.commandGrants);
  const ordinary = new Map(
    integrations
      .filter((item) => item.agent === null && item.kind === integration.kind)
      .map((item) => [item.scopeId, item]),
  );
  const available = tree
    .map((node) => node.scope)
    .filter(
      (scope) =>
        granted.has(scope.id) ||
        (integration.agent
          ? agentTargets.has(scope.id)
          : lineage(scope.id).includes(integration.scopeId)),
    );
  const open = (edit: AccessEdit) => {
    setConflict(false);
    setEditing(edit);
  };
  const filtered = available.filter((scope) =>
    scope.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const current = clampPage(page, filtered.length, pageSize);
  const supported = COMMAND_KINDS.has(integration.kind);
  const overrideReadNeeded = overrides.length > 0 && !agents.data;
  return (
    <Section
      title={<Trans>Scope access</Trans>}
      action={
        owner &&
        editable && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              open({ mode: "native", integration, scope: owner });
            }}
          >
            <Trans>Edit native access</Trans>
          </Button>
        )
      }
    >
      <div className="flex flex-wrap items-baseline gap-x-3 py-3 text-sm">
        <span className="text-muted-foreground">
          <Trans>Native tools</Trans>
        </span>
        {integration.includeDescendants ? (
          <Trans>
            <ScopeLink scope={owner} /> and child scopes
          </Trans>
        ) : (
          <Trans>
            <ScopeLink scope={owner} /> only
          </Trans>
        )}
      </div>
      {conflict ? (
        <p role="alert" className="mb-3 text-sm text-failed">
          <Trans>
            Access changed before it could be saved. Reopen the scope to review
            its current access.
          </Trans>
        </p>
      ) : null}
      {overrideReadNeeded ? (
        agents.isError ? (
          <ErrorState
            message={<Trans>Agent access could not be loaded.</Trans>}
            onRetry={() => void agents.refetch()}
            isRetrying={agents.isFetching}
          />
        ) : (
          <SkeletonRows label={t`Loading scope access…`} />
        )
      ) : (
        <>
          {available.length > pageSize || query !== "" ? (
            <ListSearch
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(1);
              }}
              label={t`Search scopes`}
              placeholder={t`Search scopes`}
            />
          ) : null}
          {filtered.length === 0 ? (
            <EmptyState
              title={
                query ? (
                  <Trans>No matching scopes.</Trans>
                ) : (
                  <Trans>No scopes have access.</Trans>
                )
              }
            />
          ) : (
            <ul className="divide-y border-y">
              {filtered
                .slice((current - 1) * pageSize, current * pageSize)
                .map((scope) => {
                  const scopeName = scope.name;
                  const sources = sourceMap.get(scope.id) ?? [];
                  const grant = granted.get(scope.id);
                  const direct = grant !== undefined;
                  const eligible =
                    effective.has(scope.id) || agentTargets.has(scope.id);
                  const nearest = lineage(scope.id)
                    .map((id) => ordinary.get(id))
                    .find(Boolean);
                  const instead =
                    !integration.agent &&
                    nearest &&
                    nearest.id !== integration.id
                      ? nearest
                      : undefined;
                  const exceptions = integration.agent
                    ? []
                    : (overridesByScope.get(scope.id) ?? []);
                  return (
                    <li
                      key={scope.id}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 py-3 text-sm"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <ScopeLink scope={scope} className="font-medium" />
                        <p className="text-xs text-muted-foreground">
                          <NativeAccess
                            {...{ integration, scope, owner, instead }}
                            effective={effective.has(scope.id)}
                          />
                        </p>
                        {exceptions.map(({ agent, blocked }) => (
                          <p
                            key={agent.id}
                            className="text-xs text-muted-foreground"
                          >
                            {blocked ? (
                              <Trans>
                                <AgentLink agent={agent} /> cannot use its
                                local-only agent connection here.
                              </Trans>
                            ) : (
                              <Trans>
                                <AgentLink agent={agent} /> uses an
                                agent-specific connection.
                              </Trans>
                            )}
                          </p>
                        ))}
                      </div>
                      {supported ? (
                        <div className="flex min-w-0 items-center justify-end gap-1">
                          <div className="min-w-0 text-end [overflow-wrap:anywhere]">
                            <p className="text-xs text-muted-foreground">
                              <Trans>Command access</Trans>
                            </p>
                            <GrantSources
                              scope={scope}
                              sources={sources}
                              effective={effective.has(scope.id)}
                              includeDescendants={
                                granted.get(scope.id)?.includeDescendants ??
                                false
                              }
                              descendantTarget={agentTargets.has(scope.id)}
                            />
                          </div>
                          {!editable ? null : direct ? (
                            <ActionsMenu
                              label={t`Command grant actions for ${scopeName}`}
                            >
                              {(eligible || grant.includeDescendants) && (
                                <DropdownMenuItem
                                  onClick={() => {
                                    open({
                                      mode: "edit",
                                      integration,
                                      scope,
                                      inactive: !eligible,
                                    });
                                  }}
                                >
                                  <Trans>Edit command grant</Trans>
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => {
                                  open({ mode: "revoke", integration, scope });
                                }}
                              >
                                <Trans>Revoke direct grant</Trans>
                              </DropdownMenuItem>
                            </ActionsMenu>
                          ) : (
                            eligible && (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t`Add direct grant for ${scopeName}`}
                                onClick={() => {
                                  open({ mode: "add", integration, scope });
                                }}
                              >
                                <PlusIcon aria-hidden />
                              </Button>
                            )
                          )}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
            </ul>
          )}
          {available.length > pageSize ? (
            <TableFooter
              page={current}
              total={filtered.length}
              pageSize={pageSize}
              onPage={setPage}
            />
          ) : null}
        </>
      )}
      {editing ? (
        <AccessDialog
          edit={editing}
          scopes={scopes}
          onConflict={() => {
            setConflict(true);
            setEditing(undefined);
          }}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
    </Section>
  );
}
