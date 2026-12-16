import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { ScopePicker } from "@/components/ui/scope-picker";
import type { ScopeDto } from "@/definitions/scope.defn";
import type {
  ScopeEffect,
  ScopeMovePreview,
} from "@/definitions/scopeMove.defn";
import { orpc } from "@/lib/orpc";
import { isWithin } from "@/lib/scopeTree";

const link = "underline underline-offset-2";

export function MoveScopeDialog({
  scope,
  scopes,
  onClose,
  onMoved,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  onClose: () => void;
  onMoved: (parent: string) => void;
}) {
  const { t } = useLingui();
  const picker = useId();
  const queryClient = useQueryClient();
  const [parent, setParent] = useState<string | null>(null);
  const [release, setRelease] = useState(false);
  const preview = useMutation(orpc.scopes.previewMove.mutationOptions());
  const move = useMutation(
    orpc.scopes.move.mutationOptions({
      onSuccess: async (data) => {
        onMoved(data.destination.name);
        await queryClient.invalidateQueries();
      },
    }),
  );
  const review = preview.data;
  const choose = (value: string | null) => {
    setParent(value);
    setRelease(false);
    move.reset();
    preview.reset();
    if (value) preview.mutate({ scopeId: scope.id, parentId: value });
  };

  const source = scopes.find((s) => s.id === scope.id) ?? scope;
  const excluded = scopes
    .filter(
      (s) => s.id === source.parentId || isWithin(scopes, s.id, source.id),
    )
    .map((s) => s.id);
  const current = scopes.find((s) => s.id === source.parentId);
  const destination = scopes.find((s) => s.id === parent);
  const stale =
    review &&
    (review.previousId !== source.parentId ||
      review.destination.name !== destination?.name ||
      review.scopes.find((s) => s.id === scope.id)?.name !== source.name);
  const error = preview.error ?? move.error;
  const code =
    preview.isError && isDefinedError(preview.error)
      ? preview.error.code
      : move.isError && isDefinedError(move.error)
        ? move.error.code
        : undefined;
  const currentLink = current ? (
    <Link className={link} to="/scopes/$scope" params={{ scope: current.slug }}>
      {current.name}
    </Link>
  ) : null;
  const name = source.name;
  const message =
    code === "MOVE_BLOCKED"
      ? t`Resolve the blockers or confirm claim release before moving.`
      : stale || code === "STALE_MOVE"
        ? t`Access changed. Reload the preview before moving.`
        : code === "TREE_BUSY"
          ? t`A scope operation is in progress. Try again when it finishes.`
          : code === "NAME_TAKEN"
            ? t`This parent already has a scope named ${name}. Rename one or choose another parent.`
            : code === "INVALID_PARENT"
              ? t`This parent is no longer available. Choose another parent.`
              : move.isError
                ? t`Could not confirm the move. Refresh the tree to check its status.`
                : t`Could not load access changes.`;
  const canMove =
    parent &&
    review &&
    !error &&
    !stale &&
    !review.blockers.length &&
    (!review.releases.length || release);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !move.isPending) onClose();
      }}
    >
      <DialogContent
        className="[overflow-wrap:anywhere] sm:max-w-lg"
        showCloseButton={!move.isPending}
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Move {name}</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Move this branch from {currentLink}. Agents keep their desks and
              files.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <Field>
            <FieldLabel htmlFor={picker}>
              <Trans>New parent</Trans>
            </FieldLabel>
            <ScopePicker
              label={t`New parent`}
              id={picker}
              scopes={scopes}
              excludeIds={excluded}
              value={parent}
              onValueChange={choose}
              disabled={move.isPending}
            />
          </Field>
          {error || stale ? (
            <ErrorState
              message={message}
              onRetry={() => {
                void queryClient
                  .query({
                    ...orpc.scopes.list.queryOptions(),
                    staleTime: 0,
                  })
                  .then(
                    (data) => {
                      const target = data.scopes.find((s) => s.id === parent);
                      if (
                        move.isError &&
                        target &&
                        data.scopes.some(
                          (s) => s.id === scope.id && s.parentId === parent,
                        )
                      ) {
                        onMoved(target.name);
                        void queryClient.invalidateQueries();
                      } else choose(parent);
                    },
                    () => {
                      choose(parent);
                    },
                  );
              }}
            />
          ) : preview.isPending ? (
            <SkeletonRows label={t`Checking access changes`} />
          ) : review ? (
            <Review
              review={review}
              release={release}
              setRelease={setRelease}
              disabled={move.isPending}
            />
          ) : (
            <p>
              {excluded.length === scopes.length ? (
                <Trans>
                  No other parent is available. Add a scope outside this branch
                  first.
                </Trans>
              ) : (
                <Trans>Choose a parent to review access changes.</Trans>
              )}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={move.isPending} onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            disabled={!canMove || move.isPending}
            isPending={move.isPending}
            onClick={() => {
              if (parent && review && canMove)
                move.mutate({
                  scopeId: scope.id,
                  parentId: parent,
                  review: review.review,
                  releaseClaims: release,
                });
            }}
          >
            <Trans>Move scope</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Review({
  review,
  release,
  setRelease,
  disabled,
}: {
  review: ScopeMovePreview;
  release: boolean;
  setRelease: (value: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  const releaseId = useId();
  const { agents, scopes, changes, blockers, releases } = review;
  const scopeCount = scopes.length,
    agentCount = agents.length;
  const agentLookup = new Map(agents.map((a) => [a.id, a]));
  const scoped = Map.groupBy(agents, (a) => a.scopeId);
  const subject = (id: string) => {
    const agent = agentLookup.get(id);
    return agent ? (
      <>
        <Link className={link} to="/agents/$agentId" params={{ agentId: id }}>
          {agent.name}
        </Link>
        {agent.archived ? <Trans> (on revival)</Trans> : null}
      </>
    ) : null;
  };
  const branch = (id: string) => {
    const s = scopes.find((item) => item.id === id);
    return s ? (
      <Link className={link} to="/scopes/$scope" params={{ scope: s.slug }}>
        {s.name} (@{s.slug})
      </Link>
    ) : null;
  };
  const groups = [
    {
      title: t`Control and messages`,
      kinds: [
        "manager",
        "revivedManager",
        "default",
        "receiver",
        "installation",
        "claim",
      ],
    },
    {
      title: t`Access changes`,
      kinds: ["secret", "eligible", "grant", "native", "command"],
    },
    {
      title: t`Inherited instructions, skills and memory`,
      kinds: ["instructions", "skill", "memory"],
    },
  ];
  return (
    <div className="space-y-3 divide-y">
      {blockers.length > 0 ? (
        <div className="space-y-2 pb-3" role="alert">
          <h3 className="font-semibold text-failed">
            <Trans>Move blocked</Trans>
          </h3>
          {blockers.map((b, i) => (
            <p key={i}>
              {b.agentId ? subject(b.agentId) : branch(b.scopeId)}:{" "}
              <Blocker effect={b} />
            </p>
          ))}
        </div>
      ) : null}
      <details className="pb-3">
        <summary className="cursor-pointer font-medium" aria-live="polite">
          <Trans>
            <Plural value={scopeCount} one="# scope" other="# scopes" /> and{" "}
            <Plural value={agentCount} one="# agent" other="# agents" />
          </Trans>
        </summary>
        {scopes.map((s) => (
          <p key={s.id} className="mt-2">
            {branch(s.id)}{" "}
            {scoped.get(s.id)?.map((a) => (
              <span key={a.id} className="ms-2">
                {subject(a.id)}
              </span>
            ))}
          </p>
        ))}
      </details>
      {groups.map((group) => {
        const rows = changes.filter((e) => group.kinds.includes(e.kind));
        if (!rows.length) return null;
        return (
          <section key={group.title} className="space-y-2 pb-3">
            <h3 className="font-semibold">{group.title}</h3>
            {Array.from(
              Map.groupBy(rows, (e) =>
                JSON.stringify([
                  e.kind,
                  e.label,
                  e.before,
                  e.after,
                  e.agentId !== undefined,
                ]),
              ),
              ([key, effects]) => {
                const first = effects[0];
                if (!first) return null;
                const all =
                  effects.length === (first.agentId ? agentCount : scopeCount);
                return (
                  <p key={key}>
                    {all ? (
                      first.agentId ? (
                        <Trans>All agents: </Trans>
                      ) : null
                    ) : (
                      <>
                        {effects.map((e, index) => (
                          <span key={e.agentId ?? e.scopeId}>
                            {index > 0 ? ", " : null}
                            {e.agentId ? subject(e.agentId) : branch(e.scopeId)}
                          </span>
                        ))}
                        :{" "}
                      </>
                    )}
                    <Effect effect={first} />
                  </p>
                );
              },
            )}
            {rows.some((e) => e.kind === "manager" && e.after) ? (
              <p className="text-xs text-muted-foreground">
                <Trans>
                  Managers can edit agents, reset machines and change grants.
                </Trans>
              </p>
            ) : null}
            {rows.some((e) => e.kind === "command" && e.after) ? (
              <p className="text-xs text-muted-foreground">
                <Trans>Commands can copy the account token.</Trans>
              </p>
            ) : null}
            {rows.some((e) => e.kind === "secret" && e.after) ? (
              <p className="text-xs text-muted-foreground">
                <Trans>
                  Agents can grant eligible keys to triggers without a direct
                  grant.
                </Trans>
              </p>
            ) : null}
          </section>
        );
      })}
      {releases.length > 0 ? (
        <section className="space-y-2 pb-3">
          <h3 className="font-semibold">
            <Trans>Release external claims</Trans>
          </h3>
          {releases.map((e, i) => {
            const fallback = e.after;
            return (
              <p key={i}>
                {e.agentId ? subject(e.agentId) : branch(e.scopeId)}:{" "}
                {e.connectionName}, {e.label}
                {fallback ? (
                  <Trans> (connection fallback: {fallback})</Trans>
                ) : null}
              </p>
            );
          })}
          <p>
            <Trans>
              A container owner may receive events instead, or delivery may
              stop. Moving back will not restore these claims.
            </Trans>
          </p>
          <label htmlFor={releaseId} className="flex items-center gap-2">
            <Checkbox
              id={releaseId}
              disabled={disabled || blockers.length > 0}
              checked={release}
              onCheckedChange={setRelease}
            />
            <Trans>Release these claims when moving</Trans>
          </label>
        </section>
      ) : null}
      {!changes.length && !releases.length && !blockers.length ? (
        <p>
          <Trans>No changes to access or message delivery.</Trans>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          <Trans>Moving back cannot recall shared data or messages.</Trans>
        </p>
      )}
    </div>
  );
}

function Blocker({ effect: e }: { effect: ScopeEffect }) {
  const record = e.triggerId ? (
    <Link
      className={link}
      to="/triggers/$triggerId"
      params={{ triggerId: e.triggerId }}
    >
      {e.label}
    </Link>
  ) : e.integrationId ? (
    <Link
      className={link}
      to="/settings/integrations/$integrationId"
      params={{ integrationId: e.integrationId }}
    >
      {e.label}
    </Link>
  ) : (
    <Link
      className={link}
      to="/settings/secrets"
      search={{ scope: e.before?.slice(1) }}
    >
      {e.label}
    </Link>
  );
  const from = e.before;
  switch (e.kind) {
    case "target":
      return (
        <Trans>
          Remove this target from {record} or choose a parent within {from}.
        </Trans>
      );
    case "connection":
      return (
        <Trans>
          Resolve the agent connection {record} or stay within {from}.
        </Trans>
      );
    case "source":
      return (
        <Trans>
          Remove the command grant on {record} or stay within {from}.
        </Trans>
      );
    case "pending":
      return (
        <Trans>
          Wait for integration delivery to finish, then review again.
        </Trans>
      );
    case "delegation":
      return (
        <Trans>
          Check dependent grants for {record} in {from}.
        </Trans>
      );
    default:
      return (
        <Trans>
          Remove the grant for {record} or choose a parent within {from}.
        </Trans>
      );
  }
}

function Effect({ effect: e }: { effect: ScopeEffect }) {
  const { t } = useLingui();
  const { before, after, label } = e;
  if (e.kind === "manager" || e.kind === "revivedManager")
    return (
      <>
        {after ? (
          <Trans>
            {label} gains manager access from {after}.
          </Trans>
        ) : (
          <Trans>
            {label} loses manager access from {before}.
          </Trans>
        )}
        {e.kind === "revivedManager" ? <Trans> (on revival)</Trans> : null}
      </>
    );
  const kind: Partial<Record<ScopeEffect["kind"], string>> = {
    default: t`Default agent`,
    receiver: t`Event recipient for ${label}`,
    installation: t`Potential app route for ${label}`,
    claim: t`Visible claim ${label}`,
    secret: t`Trigger key ${label}`,
    eligible: t`Grant eligibility for ${label}`,
    grant: t`Direct access to ${label}`,
    native: e.agentId ? t`Native tools` : t`Scope tools`,
    command: e.agentId ? t`Commands` : t`Scope commands`,
    instructions: t`Instructions`,
    skill: t`Skill ${label}`,
    memory: t`Memory entries (${label})`,
  };
  const title = kind[e.kind];
  return (
    <>
      {before && after ? (
        <Trans>
          {title}: {before} to {after}
        </Trans>
      ) : after ? (
        <Trans>
          {title}: gain {after}
        </Trans>
      ) : (
        <Trans>
          {title}: lose {before}
        </Trans>
      )}
    </>
  );
}
