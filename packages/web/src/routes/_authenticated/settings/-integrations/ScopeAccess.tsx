import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PencilIcon } from "lucide-react";
import { useId, useState } from "react";

import { TableFooter } from "@/components/page/DataTable";
import { Fact, Facts } from "@/components/page/Facts";
import { FormDialog } from "@/components/page/FormDialog";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { scopeTree } from "@/lib/scopeTree";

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
  const effective = new Set(
    integration.agent
      ? [agentScopes.get(integration.agent.id)]
      : effectiveConnectionScopes(integration, integrations, scopes).map(
          (scope) => scope.id,
        ),
  );
  const granted = new Set(integration.commandScopeIds);
  const available = scopeTree(scopes)
    .map((node) => node.scope)
    .filter((scope) => effective.has(scope.id) || granted.has(scope.id));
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
                  const exceptions = integration.agent
                    ? []
                    : overrides.flatMap((item) =>
                        item.agent &&
                        agentScopes.get(item.agent.id) === scope.id
                          ? [item.agent]
                          : [],
                      );
                  return (
                    <li
                      key={scope.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 text-sm"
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
                        <div className="flex items-center gap-1">
                          <div className="text-end">
                            <p className="text-xs text-muted-foreground">
                              <Trans>Command access</Trans>
                            </p>
                            {granted.has(scope.id) ? (
                              effective.has(scope.id) ? (
                                <Trans>Granted directly</Trans>
                              ) : (
                                <Trans>Inactive grant</Trans>
                              )
                            ) : (
                              <Trans>Not granted</Trans>
                            )}
                          </div>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t`Edit command access for ${scopeName}`}
                            onClick={() => {
                              setConflict(false);
                              setEditing({ scope, integration });
                            }}
                          >
                            <PencilIcon aria-hidden />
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
              owner={owner}
              effective={effective.has(editing.scope.id)}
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
  owner,
  effective,
  onConflict,
  onClose,
}: {
  integration: IntegrationDto;
  scope: ScopeDto;
  owner: ScopeDto | undefined;
  effective: boolean;
  onConflict: () => void;
  onClose: () => void;
}) {
  const initiallyGranted = integration.commandScopeIds.includes(scope.id);
  const [enabled, setEnabled] = useState(initiallyGranted);
  const id = useId();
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
  return (
    <FormDialog
      title={<Trans>Edit command access</Trans>}
      submitLabel={<Trans>Save access</Trans>}
      isPending={update.isPending}
      onClose={() => {
        if (!update.isPending) onClose();
      }}
      onSubmit={() => {
        if (initiallyGranted === enabled) {
          onClose();
          return;
        }
        if (enabled && !effective) {
          onConflict();
          return;
        }
        update.mutate({
          integrationId: integration.id,
          expectedCommandScopeIds: integration.commandScopeIds,
          commandScopeIds: enabled
            ? [...integration.commandScopeIds, scope.id]
            : integration.commandScopeIds.filter((id) => id !== scope.id),
        });
      }}
      error={
        update.isError ? (
          <Trans>Command access could not be saved. Try again.</Trans>
        ) : undefined
      }
    >
      <Facts className="max-sm:grid-cols-1">
        <Fact label={<Trans>Connection</Trans>}>{integration.name}</Fact>
        <Fact label={<Trans>Scope</Trans>}>{scope.name}</Fact>
      </Facts>
      <div className="space-y-1 border-t pt-3">
        <p className="text-sm font-medium">
          <Trans>Native tools</Trans>
        </p>
        <p className="text-xs text-muted-foreground">
          <NativeAccess {...{ integration, scope, owner, effective }} />
        </p>
      </div>
      <Field orientation="horizontal">
        <Checkbox
          id={id}
          aria-describedby={`${id}-risk`}
          checked={enabled}
          disabled={update.isPending}
          onCheckedChange={setEnabled}
        />
        <FieldLabel htmlFor={id}>
          <Trans>Allow command access</Trans>
        </FieldLabel>
      </Field>
      <p id={`${id}-risk`} className="text-sm text-muted-foreground">
        {integration.kind === "github" ? (
          <Trans>
            Commands can use any permission on the issued GitHub token. A
            command can copy it or print it into the transcript.
          </Trans>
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
