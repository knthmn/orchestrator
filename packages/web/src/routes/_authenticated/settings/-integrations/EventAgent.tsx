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

export function EventAgentFact({
  integration,
  scopes,
  editable = true,
}: {
  integration: IntegrationDto;
  scopes: ScopeDto[];
  editable?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const eventAgent = integration.eventAgent;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {eventAgent === null ? (
        <StateIndicator state="attention">
          <Trans>None</Trans>
        </StateIndicator>
      ) : (
        <Link
          to="/agents/$agentId"
          params={{ agentId: eventAgent.id }}
          className="font-medium underline-offset-4 hover:underline"
        >
          {eventAgent.name}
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
      {editing ? (
        <EventAgentDialog
          integration={integration}
          scopes={scopes}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </span>
  );
}

function EventAgentDialog({
  integration,
  scopes,
  onClose,
}: {
  integration: IntegrationDto;
  scopes: ScopeDto[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const id = useId();
  const hint = useId();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const [agentId, setAgentId] = useState<string | null>(
    integration.eventAgent?.id ?? null,
  );
  const candidates = (agents.data?.agents ?? []).filter(
    (agent) => agent.archivedAt === null,
  );
  const save = useMutation(
    orpc.integrations.setEventAgent.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onClose();
      },
    }),
  );
  const name = integration.name;
  return (
    <FormDialog
      title={<Trans>Event agent for {name}</Trans>}
      submitLabel={<Trans>Save</Trans>}
      isPending={save.isPending}
      onClose={onClose}
      onSubmit={() => {
        save.mutate({ integrationId: integration.id, agentId });
      }}
      error={
        save.isError
          ? t`The event agent could not be saved. Try again.`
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
            scopes={scopes}
            value={agentId}
            onValueChange={setAgentId}
          />
        )}
        <FieldDescription id={hint}>
          <Trans>
            Gets events on objects nobody owns, and events whose owner is
            archived or no longer has native access. Without one, such events
            wake nobody. It does not need access to the connection.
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
          <Trans>Remove event agent</Trans>
        </Button>
      )}
    </FormDialog>
  );
}
