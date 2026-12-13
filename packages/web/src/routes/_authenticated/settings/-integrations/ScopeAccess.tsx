import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { TableFooter } from "@/components/page/DataTable";
import { Fact, Facts } from "@/components/page/Facts";
import { ConfirmDialog, FormDialog } from "@/components/page/FormDialog";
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
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { scopeTree } from "@/lib/scopeTree";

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
  effective,
}: {
  integration: IntegrationDto;
  scope: ScopeDto;
  owner: ScopeDto | undefined;
  effective: boolean;
}) {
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
}: {
  scope: ScopeDto;
  sources: readonly ScopeDto[];
  effective: boolean;
  descendantTarget: boolean;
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
            <Trans>Granted directly</Trans>
          ) : (
            <Trans>Direct grant for descendants</Trans>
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
}: {
  integration: IntegrationDto;
  integrations: IntegrationDto[];
  scopes: ScopeDto[];
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState<{
    scope: ScopeDto;
    inheritedOnly: boolean;
    integration: IntegrationDto;
  }>();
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
  const overridesByScope = new Map<string, Agent[]>();
  let agentChain: string[] = [];
  const lineage = scopeLineageReader(scopes);
  for (const item of overrides) {
    if (!item.agent) continue;
    const current = agentScopes.get(item.agent.id);
    if (!current) continue;
    const chain = lineage(current);
    const ownerIndex = chain.indexOf(item.scopeId);
    if (ownerIndex < 0) continue;
    const agentsHere = overridesByScope.get(current) ?? [];
    agentsHere.push(item.agent);
    overridesByScope.set(current, agentsHere);
    if (item.id === integration.id) agentChain = chain.slice(0, ownerIndex + 1);
  }
  const agentTargets = new Set(agentChain);
  const effective = new Set(
    integration.agent
      ? agentChain.slice(0, 1)
      : effectiveConnectionScopes(integration, integrations, scopes).map(
          (scope) => scope.id,
        ),
  );
  const granted = new Set(integration.commandScopeIds);
  const tree = scopeTree(scopes);
  const sourceMap = commandGrantSources(tree, granted);
  const available = tree
    .map((node) => node.scope)
    .filter(
      (scope) =>
        effective.has(scope.id) ||
        granted.has(scope.id) ||
        agentTargets.has(scope.id),
    );
  const filtered = available.filter((scope) =>
    scope.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const current = clampPage(page, filtered.length, pageSize);
  const supported =
    integration.kind === "github" || integration.kind === "notion";
  const overrideReadNeeded = overrides.length > 0 && !agents.data;
  return (
    <Section title={<Trans>Scope access</Trans>}>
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
                  const direct = granted.has(scope.id);
                  const inheritedOnly = sources.length > 0 && !direct;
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
                            {...{ integration, scope, owner }}
                            effective={effective.has(scope.id)}
                          />
                        </p>
                        {exceptions.map((agent) => (
                          <p
                            key={agent.id}
                            className="text-xs text-muted-foreground"
                          >
                            <Trans>
                              <AgentLink agent={agent} /> uses an agent-specific
                              connection.
                            </Trans>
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
                              descendantTarget={agentTargets.has(scope.id)}
                            />
                          </div>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={
                              direct
                                ? t`Revoke direct grant for ${scopeName}`
                                : t`Add direct grant for ${scopeName}`
                            }
                            onClick={() => {
                              setConflict(false);
                              setEditing({
                                scope,
                                inheritedOnly,
                                integration,
                              });
                            }}
                          >
                            {direct ? (
                              <MinusIcon aria-hidden />
                            ) : (
                              <PlusIcon aria-hidden />
                            )}
                          </Button>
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
          {editing && supported ? (
            <CommandDialog
              key={editing.scope.id}
              integration={editing.integration}
              scope={editing.scope}
              inheritedOnly={editing.inheritedOnly}
              eligible={
                effective.has(editing.scope.id) ||
                agentTargets.has(editing.scope.id)
              }
              onConflict={() => {
                setConflict(true);
                setEditing(undefined);
              }}
              onClose={() => {
                setEditing(undefined);
              }}
            />
          ) : null}
        </>
      )}
    </Section>
  );
}

function CommandDialog({
  integration,
  scope,
  eligible,
  inheritedOnly,
  onConflict,
  onClose,
}: {
  integration: IntegrationDto;
  scope: ScopeDto;
  eligible: boolean;
  inheritedOnly: boolean;
  onConflict: () => void;
  onClose: () => void;
}) {
  const revoke = integration.commandScopeIds.includes(scope.id);
  const client = useQueryClient();
  const update = useMutation(
    orpc.integrations.update.mutationOptions({
      onError: async (error) => {
        if (isDefinedError(error) && error.code === "INTEGRATION_CHANGED") {
          await client.invalidateQueries({
            queryKey: orpc.integrations.list.key(),
          });
          onConflict();
        }
      },
      onSuccess: async () => {
        await client.invalidateQueries({
          queryKey: orpc.integrations.list.key(),
        });
        onClose();
      },
    }),
  );
  const close = () => {
    if (!update.isPending) onClose();
  };
  const save = () => {
    if (!revoke && !eligible) {
      onConflict();
      return;
    }
    update.mutate({
      integrationId: integration.id,
      expectedCommandScopeIds: integration.commandScopeIds,
      commandScopeIds: revoke
        ? integration.commandScopeIds.filter((id) => id !== scope.id)
        : [...integration.commandScopeIds, scope.id],
    });
  };
  const error = update.isError ? (
    <Trans>Command access could not be saved. Try again.</Trans>
  ) : undefined;
  if (revoke) {
    const connectionName = integration.name;
    const scopeName = scope.name;
    return (
      <ConfirmDialog
        title={
          <Trans>
            Revoke the {connectionName} grant at {scopeName}?
          </Trans>
        }
        description={
          <Trans>
            This removes the direct grant for this scope and its descendants
            using this connection. Access from other grants remains.
          </Trans>
        }
        confirmLabel={<Trans>Revoke direct grant</Trans>}
        onConfirm={save}
        onClose={close}
        isPending={update.isPending}
        error={error}
      />
    );
  }
  return (
    <FormDialog
      title={<Trans>Grant direct command access?</Trans>}
      submitLabel={<Trans>Grant direct access</Trans>}
      isPending={update.isPending}
      onClose={close}
      onSubmit={save}
      error={error}
    >
      <Facts className="max-sm:grid-cols-1">
        <Fact label={<Trans>Connection</Trans>}>{integration.name}</Fact>
        <Fact label={<Trans>Scope</Trans>}>{scope.name}</Fact>
      </Facts>
      <p className="text-sm">
        <Trans>
          This grants command access to agents in this scope and its descendants
          that use this connection.
        </Trans>
      </p>
      {inheritedOnly ? (
        <p className="text-sm">
          <Trans>
            This direct grant remains if the inherited grant is revoked.
          </Trans>
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {integration.kind === "github" ? (
          <>
            <Trans>
              gh and Git share access to all repositories and GitHub permissions
              available to this connection.
            </Trans>{" "}
            {integration.authMode === "github_app" ? (
              <Trans>
                GitHub issues a short-lived token for the selected repository.
              </Trans>
            ) : (
              <Trans>
                The personal access token keeps its full permissions.
              </Trans>
            )}{" "}
            <Trans>
              A process can still copy the token even when its output is
              redacted.
            </Trans>
          </>
        ) : (
          <Trans>
            Commands can use any permission on the Notion token. A command can
            copy it or print it into the transcript.
          </Trans>
        )}
      </p>
    </FormDialog>
  );
}
