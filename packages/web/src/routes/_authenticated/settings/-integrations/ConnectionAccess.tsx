import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { InfoIcon } from "lucide-react";
import { useId, useState } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import { AccessList, type AccessGrant } from "@/components/grants/AccessList";
import { AddAccessDialog } from "@/components/grants/AddAccessDialog";
import { GrantHistory } from "@/components/grants/GrantHistory";
import { recipientValue } from "@/components/grants/recipientOptions";
import { ConfirmDialog, FormDialog } from "@/components/page/FormDialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { GrantLevel } from "@/definitions/grant.defn";
import {
  COMMAND_KINDS,
  type IntegrationDto,
  type IntegrationGrantDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { GitHubCommandDisclosure } from "./GitHubCommandDisclosure";

type Action =
  | { kind: "add" }
  | { kind: "level"; grant: IntegrationGrantDto }
  | { kind: "revoke"; grant: IntegrationGrantDto };

export function ConnectionAccess({
  integration,
  agents,
  scopes,
  editable = true,
}: {
  integration: IntegrationDto;
  agents: AgentDto[];
  scopes: ScopeDto[];
  editable?: boolean;
}) {
  const [action, setAction] = useState<Action>();
  const commands = COMMAND_KINDS.has(integration.kind);
  const grantOf = (grant: AccessGrant) =>
    integration.grants.find((item) => item.id === grant.id);
  const close = () => {
    setAction(undefined);
  };
  return (
    <>
      <AccessList
        grants={integration.grants.map((grant) => ({
          ...grant,
          level: <LevelLabel level={grant.level} />,
        }))}
        agents={agents}
        scopes={scopes}
        resourceName={integration.name}
        emptyText={<Trans>Nobody can use this connection yet.</Trans>}
        readOnly={!editable}
        onAdd={() => {
          setAction({ kind: "add" });
        }}
        onRevoke={(grant) => {
          const found = grantOf(grant);
          if (found !== undefined) setAction({ kind: "revoke", grant: found });
        }}
        onChangeLevel={
          commands
            ? (grant) => {
                const found = grantOf(grant);
                if (found !== undefined)
                  setAction({ kind: "level", grant: found });
              }
            : undefined
        }
      />
      <GrantHistory
        query={(page) =>
          orpc.integrations.history.queryOptions({
            input: { integrationId: integration.id, page },
          })
        }
      />
      {action?.kind === "add" ? (
        <AddConnectionAccess
          integration={integration}
          agents={agents}
          scopes={scopes}
          onClose={close}
        />
      ) : null}
      {action?.kind === "level" ? (
        <ChangeLevel
          integration={integration}
          grant={action.grant}
          onClose={close}
        />
      ) : null}
      {action?.kind === "revoke" ? (
        <RevokeConnectionAccess
          integration={integration}
          grant={action.grant}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function LevelLabel({ level }: { level: GrantLevel }) {
  return level === "command" ? (
    <Trans>Native tools and commands</Trans>
  ) : (
    <Trans>Native tools</Trans>
  );
}

function useInvalidate(onClose: () => void) {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({
      queryKey: orpc.integrations.key(),
    });
    onClose();
  };
}

function LevelField({
  integration,
  level,
  onChange,
}: {
  integration: IntegrationDto;
  level: GrantLevel;
  onChange: (level: GrantLevel) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>{t`Access`}</FieldLabel>
        <SearchableSelect<GrantLevel>
          id={id}
          search={false}
          required
          label={t`Access`}
          value={level}
          onValueChange={(value) => {
            if (value !== null) onChange(value);
          }}
          options={[
            {
              value: "native",
              label: t`Native tools`,
              description: t`Server-side tools; the credential stays on the server`,
            },
            {
              value: "command",
              label: t`Native tools and commands`,
              description: t`Commands run in the agent's machine with the credential`,
            },
          ]}
        />
      </Field>
      {level === "command" ? (
        <div className="flex gap-2 text-sm text-muted-foreground">
          <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-2">
            <p>
              <Trans>
                Commands receive the credential and can copy it. Revoking blocks
                later use; it cannot recall copies.
              </Trans>
            </p>
            <CommandDisclosure integration={integration} />
          </div>
        </div>
      ) : null}
    </>
  );
}

function CommandDisclosure({ integration }: { integration: IntegrationDto }) {
  return (
    <p>
      {integration.kind === "github" ? (
        <GitHubCommandDisclosure mode={integration.authMode} />
      ) : integration.kind === "gitlab" ? (
        <Trans>
          glab and Git share every project and permission of the GitLab token.
        </Trans>
      ) : integration.kind === "plane" ? (
        <Trans>
          Commands can use any permission of the member who owns the Plane
          token, in every workspace the member belongs to.
        </Trans>
      ) : integration.kind === "oauth" ? (
        <Trans>Commands can use every permission of the linked account.</Trans>
      ) : (
        <Trans>Commands can use any permission on the Notion token.</Trans>
      )}
    </p>
  );
}

function AddConnectionAccess({
  integration,
  agents,
  scopes,
  onClose,
}: {
  integration: IntegrationDto;
  agents: AgentDto[];
  scopes: ScopeDto[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const name = integration.name;
  const [level, setLevel] = useState<GrantLevel>("native");
  const grant = useMutation(
    orpc.integrations.grant.mutationOptions({
      onSuccess: useInvalidate(onClose),
    }),
  );
  return (
    <AddAccessDialog
      title={t`Add access to ${name}`}
      agents={agents}
      scopes={scopes}
      granted={
        new Set(
          integration.grants.map((item) => recipientValue(item.recipient)),
        )
      }
      extraFields={
        COMMAND_KINDS.has(integration.kind) ? (
          <LevelField
            integration={integration}
            level={level}
            onChange={setLevel}
          />
        ) : undefined
      }
      isPending={grant.isPending}
      error={
        grant.isError ? t`Access could not be added. Try again.` : undefined
      }
      onClose={onClose}
      onSubmit={(recipients) => {
        grant.mutate({
          integrationId: integration.id,
          recipients: recipients.flatMap((recipient) =>
            recipient.kind === "trigger" ? [] : [recipient],
          ),
          level,
        });
      }}
    />
  );
}

function ChangeLevel({
  integration,
  grant,
  onClose,
}: {
  integration: IntegrationDto;
  grant: IntegrationGrantDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const name =
    grant.recipient.kind === "agent" ? (
      <AgentNameById agentId={grant.recipient.id} wrap />
    ) : (
      grant.recipient.name
    );
  const [level, setLevel] = useState<GrantLevel>(grant.level);
  const save = useMutation(
    orpc.integrations.setLevel.mutationOptions({
      onSuccess: useInvalidate(onClose),
    }),
  );
  return (
    <FormDialog
      title={<Trans>Change level for {name}</Trans>}
      submitLabel={t`Save`}
      submitDisabled={level === grant.level}
      isPending={save.isPending}
      error={
        save.isError ? t`The level could not be saved. Try again.` : undefined
      }
      onClose={onClose}
      onSubmit={() => {
        save.mutate({
          integrationId: integration.id,
          grantId: grant.id,
          level,
        });
      }}
    >
      <LevelField integration={integration} level={level} onChange={setLevel} />
    </FormDialog>
  );
}

function RevokeConnectionAccess({
  integration,
  grant,
  onClose,
}: {
  integration: IntegrationDto;
  grant: IntegrationGrantDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const connection = integration.name;
  const revoke = useMutation(
    orpc.integrations.revoke.mutationOptions({
      onSuccess: useInvalidate(onClose),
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
            Agents in {name} can no longer use {connection}, unless another
            grant names them. Credentials already used in commands stay with
            them.
          </Trans>
        ) : (
          <Trans>
            {name} can no longer use {connection}, unless another grant names it
            or its scope. Credentials already used in commands stay with it.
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
        revoke.mutate({ integrationId: integration.id, grantId: grant.id });
      }}
    />
  );
}
