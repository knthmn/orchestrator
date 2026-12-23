import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ErrorState } from "@/components/page/ListStates";
import { ScopeLink } from "@/components/scope/ScopeLink";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SkillDto, SkillScope } from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

export function AffectedScopes({ scopes }: { scopes: SkillScope[] }) {
  if (scopes.length === 0) return null;
  return (
    <ul className="divide-y border-y text-sm">
      {scopes.map((scope) => (
        <li key={scope.id} className="py-2">
          <ScopeLink scope={scope} />
        </li>
      ))}
    </ul>
  );
}

export function useSkillMutationDone(onDone?: () => void) {
  const queryClient = useQueryClient();
  return async (saved: SkillDto) => {
    queryClient.setQueryData(
      orpc.skills.get.queryKey({
        input: { scope: saved.scope.slug, name: saved.name },
      }),
      saved,
    );
    await queryClient.invalidateQueries({ queryKey: orpc.skills.list.key() });
    await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
    onDone?.();
  };
}

export function PublishDialog({
  skill,
  onClose,
}: {
  skill: SkillDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const ref = { scope: skill.scope.slug, name: skill.name };
  const name = skill.name;
  const publish = useMutation(
    orpc.skills.publish.mutationOptions({
      onSuccess: useSkillMutationDone(onClose),
    }),
  );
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
            <Trans>Publish {name}?</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Every scope can find it. No scope uses it until a person or the
              manager of the scope enables it.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        {publish.isError ? (
          <ErrorState
            message={t`The skill could not be published.`}
            onRetry={() => {
              publish.mutate(ref);
            }}
            isRetrying={publish.isPending}
          />
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            isPending={publish.isPending}
            onClick={() => {
              if (!publish.isPending) publish.mutate(ref);
            }}
          >
            <Trans>Publish</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function UnpublishDialog({
  skill,
  onClose,
}: {
  skill: SkillDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const ref = { scope: skill.scope.slug, name: skill.name };
  const name = skill.name;
  const unpublish = useMutation(
    orpc.skills.unpublish.mutationOptions({
      onSuccess: useSkillMutationDone(onClose),
    }),
  );
  const affected = skill.usedBy.map((used) => used.scope);
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Unpublish {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {affected.length === 0 ? (
              <Trans>
                No other scope uses it. Publishing it again enables it nowhere.
              </Trans>
            ) : (
              <Trans>
                These scopes lose it at once. Publishing it again does not
                enable it for them.
              </Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {affected.length === 0 ? null : (
          <AlertDialogBody>
            <AffectedScopes scopes={affected} />
          </AlertDialogBody>
        )}
        {unpublish.isError ? (
          <ErrorState
            message={t`The skill could not be unpublished.`}
            onRetry={() => {
              unpublish.mutate(ref);
            }}
            isRetrying={unpublish.isPending}
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={unpublish.isPending}
            onClick={() => {
              if (!unpublish.isPending) unpublish.mutate(ref);
            }}
          >
            <Trans>Unpublish</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
