import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { FormDialog } from "@/components/page/FormDialog";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import {
  COMMAND_KINDS,
  type IntegrationDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { GitHubCommandDisclosure } from "./GitHubCommandDisclosure";

export function ConnectionAccess({
  integration,
  scope,
  editable = true,
}: {
  integration: IntegrationDto;
  scope: ScopeDto | undefined;
  editable?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const scopeName = scope?.name ?? "";
  const agent = integration.agent;
  const agentName = agent?.name ?? "";
  const granted = integration.commandGrants.some(
    (grant) => grant.scopeId === integration.scopeId,
  );
  return (
    <Section title={<Trans>Access</Trans>}>
      <ul className="divide-y border-y text-sm">
        <li className="flex items-center justify-between gap-3 py-3">
          <span className="min-w-0">
            <Trans>Native tools</Trans>
            <span className="block text-xs text-muted-foreground">
              {agent === null ? (
                <Trans>Every agent of {scopeName}</Trans>
              ) : (
                <Trans>
                  Only{" "}
                  <Link
                    to="/agents/$agentId"
                    params={{ agentId: agent.id }}
                    className="underline underline-offset-2"
                  >
                    {agentName}
                  </Link>
                </Trans>
              )}
            </span>
          </span>
          <span className="text-muted-foreground">
            <Trans>Always on</Trans>
          </span>
        </li>
        {COMMAND_KINDS.has(integration.kind) ? (
          <li className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0">
              <Trans>Commands</Trans>
              <span className="block text-xs text-muted-foreground">
                <Trans>Agents of {scopeName}</Trans>
              </span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className={granted ? undefined : "text-muted-foreground"}>
                {granted ? <Trans>Granted</Trans> : <Trans>Not granted</Trans>}
              </span>
              {editable ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditing(true);
                  }}
                >
                  {granted ? <Trans>Revoke</Trans> : <Trans>Grant</Trans>}
                </Button>
              ) : null}
            </span>
          </li>
        ) : null}
      </ul>
      {editing ? (
        <CommandGrantDialog
          integration={integration}
          scopeName={scopeName}
          grant={!granted}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function CommandGrantDialog({
  integration,
  scopeName,
  grant,
  onClose,
}: {
  integration: IntegrationDto;
  scopeName: string;
  grant: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const save = useMutation(
    orpc.integrations.update.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onClose();
      },
    }),
  );
  return (
    <FormDialog
      title={grant ? t`Grant command access` : t`Revoke command access`}
      submitLabel={grant ? t`Grant access` : t`Revoke access`}
      isPending={save.isPending}
      onClose={onClose}
      onSubmit={() => {
        save.mutate({
          integrationId: integration.id,
          commandGrants: grant ? [{ scopeId: integration.scopeId }] : [],
        });
      }}
      error={
        save.isError ? t`Access could not be saved. Try again.` : undefined
      }
    >
      <p className="text-sm text-muted-foreground">
        {grant ? (
          <Trans>
            Agents of {scopeName} can run commands as this connection.
          </Trans>
        ) : (
          <Trans>
            Agents of {scopeName} can no longer run commands as this connection.
            Native tools stay.
          </Trans>
        )}
      </p>
      {grant ? (
        <p className="text-sm text-muted-foreground">
          {integration.kind === "github" ? (
            <GitHubCommandDisclosure mode={integration.authMode} />
          ) : integration.kind === "gitlab" ? (
            <Trans>
              glab and Git share every project and permission of the GitLab
              token. A process can still copy the token even when its output is
              redacted.
            </Trans>
          ) : integration.kind === "plane" ? (
            <Trans>
              Commands can use any permission of the member who owns the Plane
              token, in every workspace the member belongs to.
            </Trans>
          ) : integration.kind === "oauth" ? (
            <Trans>
              Commands can use every permission of the linked account. A command
              can copy the token or print it into the transcript.
            </Trans>
          ) : (
            <Trans>
              Commands can use any permission on the Notion token. A command can
              copy it or print it into the transcript.
            </Trans>
          )}
        </p>
      ) : null}
    </FormDialog>
  );
}
