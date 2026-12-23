import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { ErrorState } from "@/components/page/ListStates";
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
import type { SkillDto } from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

import { AffectedScopes } from "./GlobalSkillDialogs";

export function DeleteSkillDialog({
  skill,
  onClose,
}: {
  skill: SkillDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const ref = { scope: skill.scope.slug, name: skill.name };
  const name = skill.name;
  const scopeName = skill.scope.name;
  const affected = skill.usedBy.map((used) => used.scope);
  const remove = useMutation(
    orpc.skills.delete.mutationOptions({
      onSuccess: async () => {
        await navigate({ to: "/skills" });
        await queryClient.invalidateQueries({ queryKey: orpc.skills.key() });
      },
    }),
  );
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
            <Trans>Delete {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {affected.length === 0 ? (
              <Trans>
                The skill and all its files are removed for every agent of{" "}
                {scopeName}. This cannot be undone.
              </Trans>
            ) : (
              <Trans>
                The skill and all its files are removed for every agent of{" "}
                {scopeName} and of these scopes, which use it. This cannot be
                undone.
              </Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {affected.length === 0 ? null : (
          <AlertDialogBody>
            <AffectedScopes scopes={affected} />
          </AlertDialogBody>
        )}
        {remove.isError ? (
          <ErrorState
            message={t`The skill could not be deleted.`}
            onRetry={() => {
              remove.mutate(ref);
            }}
            isRetrying={remove.isPending}
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={remove.isPending}
            onClick={() => {
              if (!remove.isPending) remove.mutate(ref);
            }}
          >
            <Trans>Delete skill</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
