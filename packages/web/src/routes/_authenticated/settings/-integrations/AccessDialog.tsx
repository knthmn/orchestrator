import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Fact, Facts } from "@/components/page/Facts";
import { FormDialog } from "@/components/page/FormDialog";
import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { ScopeLink } from "@/components/scope/ScopeLink";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { AccessPreview } from "./AccessPreview";
import { GitHubCommandDisclosure } from "./GitHubCommandDisclosure";
import { ReachField } from "./ReachField";

export type AccessEdit = {
  mode: "native" | "edit" | "revoke" | "add";
  inactive?: boolean;
  integration: IntegrationDto;
  scope: ScopeDto;
};
export function AccessDialog({
  edit: { integration, scope, mode, inactive },
  scopes,
  onConflict,
  onClose,
}: {
  edit: AccessEdit;
  scopes: ScopeDto[];
  onConflict: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const client = useQueryClient();
  const native = mode === "native";
  const before = native
    ? integration.includeDescendants
    : (integration.commandGrants.find((grant) => grant.scopeId === scope.id)
        ?.includeDescendants ?? false);
  const [children, setChildren] = useState(before);
  const includeDescendants = native ? children : integration.includeDescendants;
  const commandGrants = native
    ? integration.commandGrants
    : [
        ...integration.commandGrants.filter(
          (grant) => grant.scopeId !== scope.id,
        ),
        ...(mode === "revoke"
          ? []
          : [{ scopeId: scope.id, includeDescendants: children }]),
      ];
  const changed = mode === "add" || mode === "revoke" || before !== children;
  const expectedAccess = {
    authMode: integration.authMode,
    includeDescendants: integration.includeDescendants,
    commandGrants: integration.commandGrants,
  };
  const preview = useQuery({
    ...orpc.integrations.previewAccess.queryOptions({
      input: {
        integrationId: integration.id,
        scopeId: integration.scopeId,
        kind: integration.kind,
        expectedAccess,
        includeDescendants,
        commandGrants,
      },
    }),
    enabled: changed,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const stale =
    preview.isError &&
    isDefinedError(preview.error) &&
    preview.error.code === "INTEGRATION_CHANGED";
  const restoresCommands =
    native &&
    children &&
    changed &&
    preview.isSuccess &&
    !preview.isFetching &&
    (preview.data.commandGainedScopeIds.length > 0 ||
      preview.data.agents.some(
        (agent) => !agent.commandBefore && agent.commandAfter,
      ));
  const invalidate = () =>
    client.invalidateQueries({ queryKey: orpc.integrations.list.key() });
  const save = useMutation(
    orpc.integrations.update.mutationOptions({
      onSuccess: async () => {
        await invalidate();
        onClose();
      },
      onError: async (error) => {
        if (isDefinedError(error) && error.code === "INTEGRATION_CHANGED") {
          await invalidate();
          onConflict();
        }
      },
    }),
  );
  return (
    <FormDialog
      title={
        native
          ? t`Edit native access`
          : mode === "revoke"
            ? t`Revoke direct grant`
            : mode === "add"
              ? t`Grant direct command access`
              : t`Edit command grant`
      }
      submitLabel={
        mode === "revoke"
          ? t`Revoke direct grant`
          : mode === "add"
            ? t`Grant direct access`
            : t`Save access`
      }
      isPending={save.isPending}
      submitDisabled={!changed || preview.isFetching || !preview.isSuccess}
      onClose={() => {
        if (save.isPending) return;
        if (stale) {
          void invalidate();
          onConflict();
        } else onClose();
      }}
      onSubmit={() => {
        if (preview.isSuccess && changed && !preview.isFetching)
          save.mutate({
            integrationId: integration.id,
            includeDescendants,
            commandGrants,
            expectedAccessRevision: preview.data.revision,
          });
      }}
      error={
        save.isError ? t`Access could not be saved. Try again.` : undefined
      }
    >
      <Facts>
        <Fact label={t`Connection`}>{integration.name}</Fact>
        <Fact label={native ? t`Owner scope` : t`Grant scope`}>
          <ScopeLink scope={scope} />
        </Fact>
      </Facts>
      {mode !== "revoke" && (
        <ReachField native={native} value={children} onChange={setChildren} />
      )}
      {mode === "native" || mode === "edit" ? (
        <p className="text-xs text-muted-foreground">
          {before
            ? t`Previously: Include child scopes`
            : t`Previously: This scope only`}
        </p>
      ) : null}
      {changed ? (
        stale ? (
          <p role="alert" className="text-sm text-failed">
            <Trans>
              Access changed. Close and reopen this editor to review the current
              grants.
            </Trans>
          </p>
        ) : preview.isError ? (
          <ErrorState
            message={t`Access changes could not be loaded.`}
            onRetry={() => void preview.refetch()}
            isRetrying={preview.isFetching}
          />
        ) : preview.isFetching || !preview.data ? (
          <SkeletonRows label={t`Loading access changes`} />
        ) : (
          <AccessPreview
            data={preview.data}
            scopes={scopes}
            grants={commandGrants}
            native={native}
          />
        )
      ) : null}
      <p className="text-sm text-muted-foreground">
        {inactive ? (
          <Trans>
            This grant is inactive. Narrowing it does not restore native tools
            or command access.
          </Trans>
        ) : native ? (
          <Trans>
            Command grants remain recorded but cannot be used without this
            connection.
          </Trans>
        ) : children && mode !== "revoke" ? (
          <Trans>
            Native access does not change. Child scopes using this connection
            inherit this command grant.
          </Trans>
        ) : (
          <Trans>
            Native access does not change. Child scopes will not inherit this
            command grant.
          </Trans>
        )}
      </p>
      {(restoresCommands ||
        mode === "add" ||
        (mode === "edit" && children && !before)) && (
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
          ) : (
            <Trans>
              Commands can use any permission on the Notion token. A command can
              copy it or print it into the transcript.
            </Trans>
          )}
        </p>
      )}
    </FormDialog>
  );
}
