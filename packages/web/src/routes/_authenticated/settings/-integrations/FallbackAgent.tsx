import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { FormDialog } from "@/components/page/FormDialog";
import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { AgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

export function FallbackAgentFact({
  integration,
  scope,
  editable = true,
}: {
  integration: IntegrationDto;
  scope: ScopeDto | undefined;
  editable?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const fallback = integration.fallbackAgent;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {fallback === null ? (
        <StateIndicator state="attention">
          <Trans>None</Trans>
        </StateIndicator>
      ) : (
        <Link
          to="/agents/$agentId"
          params={{ agentId: fallback.id }}
          className="font-medium underline-offset-4 hover:underline"
        >
          {fallback.name}
        </Link>
      )}
      {editable ? (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            setEditing(true);
          }}
        >
          <Trans>Change</Trans>
        </Button>
      ) : null}
      {editing && scope !== undefined ? (
        <FallbackAgentDialog
          integration={integration}
          scope={scope}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </span>
  );
}

function FallbackAgentDialog({
  integration,
  scope,
  onClose,
}: {
  integration: IntegrationDto;
  scope: ScopeDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const id = useId();
  const hint = useId();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const [agentId, setAgentId] = useState<string | null>(
    integration.fallbackAgent?.id ?? null,
  );
  const candidates = (agents.data?.agents ?? []).filter(
    (agent) => agent.scopeId === scope.id && agent.archivedAt === null,
  );
  const save = useMutation(
    orpc.integrations.setFallbackAgent.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onClose();
      },
    }),
  );
  const name = integration.name;
  const scopeName = scope.name;
  return (
    <FormDialog
      title={<Trans>Fallback agent for {name}</Trans>}
      submitLabel={<Trans>Save</Trans>}
      isPending={save.isPending}
      onClose={onClose}
      onSubmit={() => {
        save.mutate({ integrationId: integration.id, agentId });
      }}
      error={
        save.isError
          ? t`The fallback agent could not be saved. Try again.`
          : undefined
      }
    >
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id}>
          <Trans>Agent</Trans>
        </FieldLabel>
        {agents.isPending ? (
          <SkeletonRows label={t`Loading agents`} rows={1} />
        ) : agents.isError ? (
          <ErrorState
            message={<Trans>The agents could not be loaded.</Trans>}
            onRetry={() => {
              void agents.refetch();
            }}
            isRetrying={agents.isFetching}
          />
        ) : (
          <AgentPicker
            id={id}
            label={t`Agent`}
            aria-describedby={hint}
            agents={candidates}
            scopes={[scope]}
            value={agentId}
            onValueChange={setAgentId}
          />
        )}
        <FieldDescription id={hint}>
          <Trans>
            Gets events on objects nobody owns, and events whose owner is
            archived or left {scopeName}. Without one, such events wake nobody.
          </Trans>
        </FieldDescription>
      </Field>
      {agentId === null ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => {
            setAgentId(null);
          }}
        >
          <Trans>Remove fallback agent</Trans>
        </Button>
      )}
    </FormDialog>
  );
}
