import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Fact, Facts } from "@/components/page/Facts";
import { InlineError, SkeletonRows } from "@/components/page/ListStates";
import type { RelatedRecord } from "@/components/page/RelatedRecordsSummary";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";

import { EligibilityField } from "./EligibilityField";
import { EligibilityRows } from "./EligibilityRows";

export function EligibilityDialog({
  secret,
  agents,
  scopes,
  onClose,
  onSaved,
}: {
  secret: SecretDto;
  agents: AgentDto[];
  scopes: ScopeDto[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [includeChildScopes, setIncludeChildScopes] = useState(
    secret.includeChildScopes,
  );
  const changed = includeChildScopes !== secret.includeChildScopes;
  const input = { secretId: secret.id, includeChildScopes };
  const preview = useQuery(
    orpc.secrets.previewReach.queryOptions({ input, enabled: changed }),
  );
  const save = useMutation(
    orpc.secrets.update.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.secrets.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.triggers.key() }),
        ]);
        onSaved();
        onClose();
      },
    }),
  );
  const stale =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "STALE_PREVIEW";
  const impact = changed && preview.isSuccess ? preview.data : undefined;
  const canSave =
    impact !== undefined && !preview.isFetching && !save.isPending && !stale;
  const submit = () => {
    if (canSave) save.mutate({ ...input, previewToken: impact.previewToken });
  };
  const scopeById = new Map(scopes.map((scope) => [scope.id, scope]));
  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  const actor = secret.reachChangedBy ?? t`Unknown user`;
  const items: RelatedRecord[] = [];
  if (impact !== undefined) {
    for (const [ids, state] of [
      [impact.lostAgentIds, t`Grant removed`],
      [impact.retainedAgentIds, t`Keeps its grant`],
      [impact.gainedAgentIds, t`Gains access`],
    ] as const) {
      for (const id of ids) {
        const agent = agentById.get(id);
        const scopeName =
          scopeById.get(agent?.scopeId ?? "")?.name ?? t`Unavailable scope`;
        const lostIssuer = secret.grants.some(
          (grant) =>
            grant.agentId === id &&
            grant.delegated &&
            grant.grantedByAgentId !== null &&
            impact.lostAgentIds.includes(grant.grantedByAgentId),
        );
        const source = !lostIssuer
          ? state
          : impact.retainedAgentIds.includes(id)
            ? t`Keeps an independent grant; a passed-on grant is removed`
            : t`Passed-on grant removed`;
        items.push({
          id: `agent:${id}`,
          label: agent?.name ?? id,
          link: { to: "/agents/$agentId", params: { agentId: id } },
          description: t`Agent in ${scopeName}: ${source}`,
        });
      }
    }
    for (const [triggers, state] of [
      [impact.lostTriggers, t`Grant removed`],
      [impact.retainedTriggers, t`Keeps its grant`],
    ] as const) {
      for (const trigger of triggers) {
        const scopeName =
          scopeById.get(trigger.scopeId)?.name ?? t`Unavailable scope`;
        items.push({
          id: `trigger:${trigger.id}`,
          label: trigger.name,
          link: {
            to: "/triggers/$triggerId",
            params: { triggerId: trigger.id },
          },
          description: t`Trigger in ${scopeName}: ${state}`,
        });
      }
    }
  }
  const lost =
    (impact?.lostAgentIds.length ?? 0) + (impact?.lostTriggers.length ?? 0);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Edit grant eligibility</Trans>
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Facts>
            <Fact label={t`Raw secret`}>
              <span className="font-mono">{secret.key}</span>
            </Fact>
            <Fact label={t`Owner scope`}>
              <ScopeLink scope={scopeById.get(secret.scopeId)} />
            </Fact>
          </Facts>
          <EligibilityField
            includeChildren={includeChildScopes}
            previous={secret.includeChildScopes}
            onChange={(value) => {
              setIncludeChildScopes(value);
              save.reset();
            }}
          />
          {secret.reachChangedAt == null ? null : (
            <p className="text-xs text-muted-foreground">
              <Trans>
                Changed <RelativeTime date={secret.reachChangedAt} /> by {actor}
              </Trans>
            </p>
          )}
          {changed && preview.isPending ? (
            <SkeletonRows label={t`Checking affected recipients`} />
          ) : null}
          {changed && preview.isError ? (
            <InlineError
              message={t`Grant eligibility could not be checked.`}
              onRetry={() => {
                void preview.refetch();
              }}
              isRetrying={preview.isFetching}
            />
          ) : null}
          {impact === undefined ? null : (
            <>
              <ScopeChanges
                ids={impact.gainedScopeIds}
                scopeById={scopeById}
                label={t`Newly eligible scopes`}
              />
              <ScopeChanges
                ids={impact.lostScopeIds}
                scopeById={scopeById}
                label={t`Scopes losing eligibility`}
              />
              <ScopeChanges
                ids={impact.shadowedScopeIds}
                scopeById={scopeById}
                label={t`Scopes shadowed by a nearer secret with this key`}
              />
              {items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  <Trans>No grants change.</Trans>
                </p>
              ) : (
                <EligibilityRows title={t`Affected recipients`} items={items} />
              )}

              <p className="text-sm text-muted-foreground">
                {includeChildScopes ? (
                  <Trans>
                    Allowing grants does not grant access or restore removed
                    grants.
                  </Trans>
                ) : (
                  <Trans>
                    Allowing child scopes again will not restore removed grants.
                  </Trans>
                )}
              </p>
            </>
          )}
          {save.isError ? (
            <InlineError
              message={
                stale
                  ? t`Access changed. Check the updated preview before saving.`
                  : t`Grant eligibility could not be saved.`
              }
              onRetry={() => {
                if (stale) {
                  save.reset();
                  void preview.refetch();
                } else submit();
              }}
              isRetrying={save.isPending || preview.isFetching}
            />
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            variant={lost > 0 ? "destructive" : "default"}
            onClick={submit}
            disabled={!canSave && !save.isPending}
            isPending={save.isPending}
          >
            {lost > 0 ? (
              <Plural
                value={lost}
                one="Remove # grant"
                other="Remove # grants"
              />
            ) : (
              <Trans>Save eligibility</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ScopeChanges({
  ids,
  scopeById,
  label,
}: {
  ids: string[];
  scopeById: Map<string, ScopeDto>;
  label: string;
}) {
  return (
    <EligibilityRows
      title={label}
      items={ids.map((id) => {
        const scope = scopeById.get(id);
        return scope === undefined
          ? { id, label: id }
          : {
              id,
              label: scope.name,
              link: { to: "/scopes/$scope", params: { scope: scope.slug } },
            };
      })}
    />
  );
}
