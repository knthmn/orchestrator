import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { AgentAvatarById } from "@/components/agent/AgentAvatar";
import { AgentNameById, useAgentLabels } from "@/components/agent/AgentName";
import { ActionsMenu } from "@/components/page/ActionsMenu";
import {
  type DataColumn,
  DataTable,
  PrimaryCell,
} from "@/components/page/DataTable";
import { ConfirmDialog, FormDialog } from "@/components/page/FormDialog";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { AgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import { orpc } from "@/lib/orpc";

export function AdministrationSettings() {
  const { t } = useLingui();
  const client = useQueryClient();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const [granting, setGranting] = useState(false);
  const { label } = useAgentLabels();
  const [revoking, setRevoking] = useState<string>();
  const [notice, setNotice] = useState<{ id: string; granted: boolean }>();
  const name = notice && label(notice.id);
  const heading = useRef<HTMLHeadingElement>(null);
  const scopeById = new Map(
    (scopes.data?.scopes ?? []).map((scope) => [scope.id, scope]),
  );
  const all = agents.data?.agents ?? [];
  const administrators = all.filter(
    (agent) => agent.administrator && agent.archivedAt === null,
  );
  const saved = async (id: string, granted: boolean) => {
    await client.invalidateQueries({ queryKey: orpc.agents.key() });
    setNotice({ id, granted });
  };
  const retry = () => {
    void agents.refetch();
    void scopes.refetch();
  };
  const columns: DataColumn<AgentDto, never>[] = [
    {
      id: "agent",
      header: t`Agent`,
      keepOnMobile: true,
      cell: (agent) => (
        <PrimaryCell
          leading={
            <AgentAvatarById
              agentId={agent.id}
              size={32}
              className="shrink-0"
            />
          }
          name={agent.name}
          link={{
            to: "/agents/$agentId",
            params: { agentId: agent.id },
            "aria-label": label(agent.id),
          }}
        />
      ),
    },
    {
      id: "scope",
      header: t`Scope`,
      className: "w-40",
      keepOnMobile: true,
      cell: (agent) => (
        <ScopeLink scope={scopeById.get(agent.scopeId)} compact />
      ),
    },
    {
      id: "granted",
      header: t`Granted`,
      className: "w-48",
      visibleFrom: "lg",
      cell: (agent) =>
        agent.administratorGrantedAt === null ? null : (
          <span className="text-muted-foreground">
            {agent.administratorGrantedBy?.name ?? ""},{" "}
            <RelativeTime date={agent.administratorGrantedAt} />
          </span>
        ),
    },
    {
      id: "actions",
      header: (
        <span className="sr-only">
          <Trans>Actions</Trans>
        </span>
      ),
      keepOnMobile: true,
      className: "w-16",
      align: "end",
      cell: (agent) => {
        const name = label(agent.id);
        return (
          <ActionsMenu label={t`Actions for ${name}`}>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setNotice(undefined);
                setRevoking(agent.id);
              }}
            >
              <Trans>Revoke administrator</Trans>
            </DropdownMenuItem>
          </ActionsMenu>
        );
      },
    },
  ];
  const loading = agents.isPending || scopes.isPending;
  const failed = agents.data === undefined || scopes.data === undefined;
  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title={t`Administration`}
        count={agents.data === undefined ? undefined : administrators.length}
        headingProps={{ ref: heading, tabIndex: -1 }}
        actions={
          <Button
            disabled={failed}
            onClick={() => {
              setNotice(undefined);
              setGranting(true);
            }}
          >
            <Trans>Grant administrator</Trans>
          </Button>
        }
      />
      <p role="status" className="sr-only">
        {notice === undefined
          ? null
          : notice.granted
            ? t`${name} is now an administrator.`
            : t`${name} is no longer an administrator.`}
      </p>
      {(agents.isError && agents.data !== undefined) ||
      (scopes.isError && scopes.data !== undefined) ? (
        <InlineError
          message={t`Administrators could not be refreshed.`}
          onRetry={retry}
          isRetrying={agents.isFetching || scopes.isFetching}
        />
      ) : null}
      {loading ? (
        <SkeletonRows label={t`Loading administrators…`} variant="table" />
      ) : failed ? (
        <ErrorState
          message={t`Administrators could not be loaded.`}
          onRetry={retry}
          isRetrying={agents.isFetching || scopes.isFetching}
        />
      ) : administrators.length === 0 ? (
        <EmptyState
          title={t`No administrators`}
          description={t`Grant administrator to an agent to let it administer scopes.`}
        />
      ) : (
        <DataTable
          caption={t`Administrators`}
          columns={columns}
          rows={administrators}
          getRowId={(agent) => agent.id}
        />
      )}
      {granting && scopes.data !== undefined ? (
        <GrantDialog
          agents={all.filter(
            (agent) => !agent.administrator && agent.archivedAt === null,
          )}
          scopes={scopes.data.scopes}
          onClose={() => {
            setGranting(false);
          }}
          onSaved={async ({ id }) => {
            setGranting(false);
            await saved(id, true);
          }}
        />
      ) : null}
      {revoking === undefined ? null : (
        <RevokeDialog
          agentId={revoking}
          onClose={() => {
            setRevoking(undefined);
            heading.current?.focus();
          }}
          onSaved={async () => {
            setRevoking(undefined);
            heading.current?.focus();
            await saved(revoking, false);
          }}
        />
      )}
    </div>
  );
}

function GrantDialog({
  agents,
  scopes,
  onClose,
  onSaved,
}: {
  agents: AgentDto[];
  scopes: Parameters<typeof AgentPicker>[0]["scopes"];
  onClose: () => void;
  onSaved: (agent: AgentDto) => Promise<void>;
}) {
  const { t } = useLingui();
  const fieldId = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const grant = useMutation(
    orpc.agents.setAdministrator.mutationOptions({
      onSuccess: (agent) => onSaved(agent),
    }),
  );
  return (
    <FormDialog
      title={<Trans>Grant administrator</Trans>}
      submitLabel={<Trans>Grant administrator</Trans>}
      submitDisabled={picked === null}
      isPending={grant.isPending}
      error={
        grant.isError
          ? t`The capability could not be granted. Try again.`
          : undefined
      }
      onSubmit={() => {
        if (picked !== null)
          grant.mutate({ agentId: picked, administrator: true });
      }}
      onClose={() => {
        if (!grant.isPending) onClose();
      }}
    >
      <Field>
        <FieldLabel htmlFor={fieldId}>
          <Trans>Agent</Trans>
        </FieldLabel>
        <AgentPicker
          id={fieldId}
          agents={agents}
          scopes={scopes}
          value={picked}
          onValueChange={setPicked}
        />
      </Field>
      <div className="space-y-2 text-sm">
        <p>
          <Trans>In every scope, the agent can:</Trans>
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <Trans>create scopes</Trans>
          </li>
          <li>
            <Trans>give and take Manages scope</Trans>
          </li>
          <li>
            <Trans>edit instructions and trust policies</Trans>
          </li>
        </ul>
        <p className="text-muted-foreground">
          <Trans>
            Through trust policies it can steer agents with access it does not
            hold. Archiving or moving the agent ends it.
          </Trans>
        </p>
      </div>
    </FormDialog>
  );
}

function RevokeDialog({
  agentId,
  onClose,
  onSaved,
}: {
  agentId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useLingui();
  const revoke = useMutation(
    orpc.agents.setAdministrator.mutationOptions({ onSuccess: onSaved }),
  );
  return (
    <ConfirmDialog
      title={
        <span className="break-words">
          <Trans>
            Revoke administrator from <AgentNameById agentId={agentId} wrap />?
          </Trans>
        </span>
      }
      description={t`It loses the administrator tools at once. Changes it made stay in place.`}
      confirmLabel={t`Revoke administrator`}
      isPending={revoke.isPending}
      error={
        revoke.isError
          ? t`The capability could not be revoked. Try again.`
          : undefined
      }
      onConfirm={() => {
        revoke.mutate({ agentId, administrator: false });
      }}
      onClose={() => {
        if (!revoke.isPending) onClose();
      }}
    />
  );
}
