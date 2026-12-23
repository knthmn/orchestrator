import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import { AccessList, type AccessGrant } from "@/components/grants/AccessList";
import { AddAccessDialog } from "@/components/grants/AddAccessDialog";
import { GrantHistory } from "@/components/grants/GrantHistory";
import { recipientValue } from "@/components/grants/recipientOptions";
import { routeCrumbs } from "@/components/page/Breadcrumbs";
import { Fact, Facts } from "@/components/page/Facts";
import { ConfirmDialog } from "@/components/page/FormDialog";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { TRIGGER_SECRETS_MAX } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { DeleteSecretDialog } from "../-secrets/DeleteSecretDialog";
import { SecretDialog } from "../-secrets/SecretDialog";
import { ValueDialog } from "../-secrets/ValueDialog";

export const Route = createFileRoute(
  "/_authenticated/settings/secrets/$secretId",
)({
  component: SecretPage,
  staticData: {
    crumbs: routeCrumbs({
      query: () => orpc.secrets.list.queryOptions(),
      crumbs: ({ i18n, data, params }) => {
        const fallback = i18n._(msg`Secret`);
        return [
          {
            label:
              data === undefined
                ? undefined
                : (data.secrets.find((row) => row.id === params["secretId"])
                    ?.key ?? fallback),
            fallback,
          },
        ];
      },
    }),
  },
});

type Action =
  | { kind: "edit" | "value" | "deleteValue" | "delete" | "add" }
  | { kind: "revoke"; grant: AccessGrant };

function SecretPage() {
  const { secretId } = Route.useParams();
  const { t } = useLingui();
  const navigate = Route.useNavigate();
  const [action, setAction] = useState<Action>();
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const queries = [secrets, agents, scopes];
  const failed = queries.filter((query) => query.isError);
  const ReadError = failed.some((query) => query.data === undefined)
    ? ErrorState
    : InlineError;
  const error =
    failed.length === 0 ? null : (
      <ReadError
        message={<Trans>Secret details could not be loaded.</Trans>}
        onRetry={() => {
          for (const query of failed) void query.refetch();
        }}
        isRetrying={failed.some((query) => query.isFetching)}
      />
    );
  if (!secrets.data || !agents.data || !scopes.data)
    return error ?? <SkeletonRows label={t`Loading secret…`} />;
  const secret = secrets.data.secrets.find((row) => row.id === secretId);
  if (!secret)
    return (
      <>
        <PageHeader title={<Trans>Secret not found</Trans>} />
        {error}
      </>
    );
  const close = () => {
    setAction(undefined);
  };
  const agentList = agents.data.agents;
  const scopeList = scopes.data.scopes;
  return (
    <div className="space-y-6">
      <PageHeader
        title={<span className="font-mono">{secret.key}</span>}
        status={
          secret.valueSetAt === null ? (
            <StateIndicator state="attention">
              <Trans>Needs value</Trans>
            </StateIndicator>
          ) : undefined
        }
        actions={
          <Button
            onClick={() => {
              setAction({ kind: "value" });
            }}
          >
            {secret.valueSetAt === null ? (
              <Trans>Set value</Trans>
            ) : (
              <Trans>Replace value</Trans>
            )}
          </Button>
        }
        menu={
          <>
            <DropdownMenuItem
              onClick={() => {
                setAction({ kind: "edit" });
              }}
            >
              <Trans>Edit description</Trans>
            </DropdownMenuItem>
            {secret.valueSetAt === null ? null : (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => {
                  setAction({ kind: "deleteValue" });
                }}
              >
                <Trans>Delete value</Trans>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setAction({ kind: "delete" });
              }}
            >
              <Trans>Delete secret</Trans>
            </DropdownMenuItem>
          </>
        }
      />
      {error}
      <Facts>
        <Fact label={<Trans>Description</Trans>}>
          {secret.description === "" ? (
            <span className="text-muted-foreground">
              <Trans>None</Trans>
            </span>
          ) : (
            secret.description
          )}
        </Fact>
        <Fact label={<Trans>Value</Trans>}>
          {secret.valueSetAt === null ? (
            <Trans>Not entered yet</Trans>
          ) : (
            <Trans>
              Set <RelativeTime date={secret.valueSetAt} />
            </Trans>
          )}
        </Fact>
        {secret.declaredBy === null ? null : (
          <Fact label={<Trans>Declared by</Trans>}>
            <DeclaredBy secret={secret} agents={agentList} />
          </Fact>
        )}
        {secret.triggerNames.length === 0 ? null : (
          <Fact label={<Trans>Triggers</Trans>}>
            {secret.triggerNames.join(", ")}
          </Fact>
        )}
      </Facts>
      <AccessList
        grants={secret.grants}
        agents={agentList}
        scopes={scopeList}
        resourceName={secret.key}
        emptyText={<Trans>Nobody can use this secret yet.</Trans>}
        onAdd={() => {
          setAction({ kind: "add" });
        }}
        onRevoke={(grant) => {
          setAction({ kind: "revoke", grant });
        }}
      />
      <GrantHistory
        query={(page) =>
          orpc.secrets.history.queryOptions({ input: { secretId, page } })
        }
      />
      {action?.kind === "edit" ? (
        <SecretDialog secret={secret} onSaved={close} onClose={close} />
      ) : null}
      {action?.kind === "value" ? (
        <ValueDialog secret={secret} onClose={close} onSaved={close} />
      ) : null}
      {action?.kind === "delete" || action?.kind === "deleteValue" ? (
        <DeleteSecretDialog
          secret={secret}
          what={action.kind === "delete" ? "secret" : "value"}
          onClose={close}
          onDeleted={() => {
            if (action.kind === "delete")
              void navigate({ to: "/settings/secrets" });
            else close();
          }}
        />
      ) : null}
      {action?.kind === "add" ? (
        <AddSecretAccess
          secret={secret}
          agents={agentList}
          scopes={scopeList}
          onClose={close}
        />
      ) : null}
      {action?.kind === "revoke" ? (
        <RevokeSecretAccess
          secret={secret}
          grant={action.grant}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function DeclaredBy({
  secret: declared,
  agents,
}: {
  secret: SecretDto;
  agents: Pick<AgentDto, "id">[];
}) {
  const agent = declared.declaredBy;
  if (agent === null) return null;
  return agents.some((item) => item.id === agent.id) ? (
    <Link
      to="/agents/$agentId"
      params={{ agentId: agent.id }}
      className="underline underline-offset-4"
    >
      <AgentNameById agentId={agent.id} />
    </Link>
  ) : (
    <AgentNameById agentId={agent.id} />
  );
}

function AddSecretAccess({
  secret: target,
  agents,
  scopes,
  onClose,
}: {
  secret: SecretDto;
  agents: AgentDto[];
  scopes: ScopeDto[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const key = target.key;
  const queryClient = useQueryClient();
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const personTriggers = (triggers.data?.triggers ?? []).filter(
    (trigger) => trigger.owner === null && trigger.handler !== null,
  );
  const grant = useMutation(
    orpc.secrets.grant.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.secrets.key(),
        });
        onClose();
      },
    }),
  );
  const errorText = () => {
    if (isDefinedError(grant.error)) {
      if (grant.error.code === "SECRET_NAME_CONFLICT") {
        const { trigger } = grant.error.data;
        return t`The trigger ${trigger} already has a private secret named ${key}. No access was added.`;
      }
      if (grant.error.code === "SIGNING_KEY_AS_SECRET") {
        const { trigger, key: signingKey } = grant.error.data;
        if (signingKey !== key)
          return t`The webhook ${trigger} has its signing key ${signingKey} as a secret too. Remove ${signingKey} from its secrets first. No access was added.`;
        return t`${key} is the signing key of the webhook ${trigger}, so its handler cannot have it as a secret too. No access was added.`;
      }
      if (grant.error.code === "TOO_MANY_SECRETS") {
        const { trigger } = grant.error.data;
        const max = TRIGGER_SECRETS_MAX;
        return t`The trigger ${trigger} already has ${max} secrets. No access was added.`;
      }
    }
    return t`Access could not be added. Try again.`;
  };
  return (
    <AddAccessDialog
      title={t`Add access to ${key}`}
      agents={agents}
      scopes={scopes}
      triggers={personTriggers}
      granted={
        new Set(target.grants.map((item) => recipientValue(item.recipient)))
      }
      warning={
        <Trans>
          Commands receive the value and can copy it. Revoking blocks later use;
          it cannot recall copies.
        </Trans>
      }
      isPending={grant.isPending}
      error={grant.isError ? errorText() : undefined}
      onClose={onClose}
      onSubmit={(recipients) => {
        grant.mutate({ secretId: target.id, recipients });
      }}
    />
  );
}

function RevokeSecretAccess({
  secret: target,
  grant,
  onClose,
}: {
  secret: SecretDto;
  grant: AccessGrant;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const key = target.key;
  const queryClient = useQueryClient();
  const revoke = useMutation(
    orpc.secrets.revoke.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.secrets.key(),
        });
        onClose();
      },
    }),
  );
  const name =
    grant.recipient.kind === "agent" ? (
      <AgentNameById agentId={grant.recipient.id} wrap />
    ) : (
      grant.recipient.name
    );
  return (
    <ConfirmDialog
      title={<Trans>Revoke access for {name}?</Trans>}
      description={
        grant.recipient.kind === "scope" ? (
          <Trans>
            Agents in {name} can no longer use {key}, unless another grant names
            them. Copies already made stay.
          </Trans>
        ) : grant.recipient.kind === "trigger" ? (
          <Trans>
            The trigger {name} can no longer read {key} from its next run on.
          </Trans>
        ) : (
          <Trans>
            {name} can no longer use {key}, unless another grant names it or its
            scope. Copies already made stay.
          </Trans>
        )
      }
      confirmLabel={t`Revoke access`}
      isPending={revoke.isPending}
      error={
        revoke.isError ? t`Access could not be revoked. Try again.` : undefined
      }
      onClose={onClose}
      onConfirm={() => {
        revoke.mutate({ secretId: target.id, grantId: grant.id });
      }}
    />
  );
}
