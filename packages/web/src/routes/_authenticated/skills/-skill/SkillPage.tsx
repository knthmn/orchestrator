import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";

import { Fact, Facts } from "@/components/page/Facts";
import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { Page, PageBackLink, PageHeader } from "@/components/page/Page";
import { ScopeLink } from "@/components/scope/ScopeLink";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  SKILL_FILE,
  SKILL_MAX_MIB,
  type SkillDto,
} from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

import { MoveSkillDialog } from "./MoveSkillDialog";
import { SkillUpdated } from "./SkillUpdated";
import { useSkillProblemText } from "./useSkillProblemText";

function BackToSkills() {
  return (
    <PageBackLink to="/skills">
      <Trans>Back to skills</Trans>
    </PageBackLink>
  );
}

export function SkillPageStatus({
  failed,
  onRetry,
  isRetrying,
}: {
  failed: boolean;
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useLingui();
  return (
    <Page>
      <BackToSkills />
      {failed ? (
        <ErrorState
          message={t`The skill could not be loaded. It may have been deleted.`}
          onRetry={onRetry}
          isRetrying={isRetrying}
        />
      ) : (
        <SkeletonRows label={t`Loading the skill`} />
      )}
    </Page>
  );
}

export function SkillPage({ skill }: { skill: SkillDto }) {
  const { t, i18n } = useLingui();
  const { problem } = useSkillProblemText();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const moved = useRef(false);
  const formId = useId();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const ref = { scope: skill.scope.slug, name: skill.name };
  const scopeName = skill.scope.name;
  const textFiles = skill.files.filter((file) => file.text !== null);
  const otherFiles = skill.files.filter((file) => file.text === null);
  const changed = Object.keys(edits).length > 0;
  const skillName = skill.name;
  const maxSize = new Intl.NumberFormat(i18n.locale).format(SKILL_MAX_MIB);

  const save = useMutation(
    orpc.skills.save.mutationOptions({
      onSuccess: async (saved) => {
        queryClient.setQueryData(
          orpc.skills.get.queryKey({
            input: { scope: saved.scope.slug, name: saved.name },
          }),
          saved,
        );
        const savedText = new Map(
          saved.files.map((file) => [file.path, file.text]),
        );
        setEdits((current) =>
          Object.fromEntries(
            Object.entries(current).filter(
              ([path, value]) => savedText.get(path) !== value,
            ),
          ),
        );
        await queryClient.invalidateQueries({
          queryKey: orpc.skills.list.key(),
        });
      },
    }),
  );
  const remove = useMutation(
    orpc.skills.delete.mutationOptions({
      onSuccess: async () => {
        setEdits({});
        await queryClient.invalidateQueries({ queryKey: orpc.skills.key() });
        void navigate({ to: "/skills" });
      },
    }),
  );
  const blocker = useBlocker({
    shouldBlockFn: () => changed && !remove.isSuccess && !moved.current,
    enableBeforeUnload: () => changed,
    withResolver: true,
  });

  const saveError = !save.isError
    ? undefined
    : isDefinedError(save.error) && save.error.code === "SKILL_NOT_FOUND"
      ? t`An agent or a user deleted this skill. Copy your text, then create the skill again.`
      : isDefinedError(save.error) && save.error.code === "SKILL_TOO_LARGE"
        ? t`The skill is larger than ${maxSize} MiB. Shorten its files and save again.`
        : t`The skill could not be saved. Try again.`;

  return (
    <Page>
      <PageHeader
        above={<BackToSkills />}
        title={skill.name}
        description={skill.description === "" ? undefined : skill.description}
        actions={
          <Button type="submit" form={formId} isPending={save.isPending}>
            <Trans>Save skill</Trans>
          </Button>
        }
        menu={
          <>
            <DropdownMenuItem
              disabled={scopes.data === undefined}
              onClick={() => {
                setMoving(true);
              }}
            >
              <Trans>Move to scope</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!changed}
              onClick={() => {
                setEdits({});
              }}
            >
              <Trans>Discard changes</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                remove.reset();
                setDeleting(true);
              }}
            >
              <Trans>Delete skill</Trans>
            </DropdownMenuItem>
          </>
        }
      />
      <Facts>
        <Fact label={t`Scope`}>
          <ScopeLink scope={skill.scope} />
        </Fact>
        <Fact label={t`Last edited`}>
          <SkillUpdated skill={skill} />
        </Fact>
      </Facts>
      <p className="text-sm text-muted-foreground">
        <Trans>
          Visible to agents in this scope and below. Agents in this scope and
          managers of this scope can edit the skill.
        </Trans>
      </p>
      {scopes.isError ? (
        <ErrorState
          message={t`Scopes could not be loaded.`}
          onRetry={() => {
            void scopes.refetch();
          }}
          isRetrying={scopes.isFetching}
        />
      ) : null}
      {skill.problems.length === 0 ? null : (
        <div className="space-y-1 border-y py-3 text-sm text-failed">
          {skill.problems.map((code) => (
            <p key={code}>{problem(code)}</p>
          ))}
          <p>
            <Trans>Agents still see the skill, with these problems.</Trans>
          </p>
        </div>
      )}
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!save.isPending) save.mutate({ ...ref, textFiles: edits });
        }}
      >
        {textFiles.map((file) => (
          <TextFileField
            key={file.path}
            path={file.path}
            value={edits[file.path] ?? file.text ?? ""}
            onChange={(value) => {
              setEdits((current) => {
                return !save.isPending && value === file.text
                  ? Object.fromEntries(
                      Object.entries(current).filter(
                        ([path]) => path !== file.path,
                      ),
                    )
                  : { ...current, [file.path]: value };
              });
            }}
          />
        ))}
        {otherFiles.length === 0 ? null : (
          <section className="space-y-1">
            <h2 className="text-sm font-medium">
              <Trans>Other files</Trans>
            </h2>
            <ul className="text-sm text-muted-foreground">
              {otherFiles.map((file) => (
                <li key={file.path} className="break-all">
                  <FileSize path={file.path} size={file.size} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {saveError === undefined ? null : (
          <ErrorState
            message={saveError}
            onRetry={() => {
              save.mutate({ ...ref, textFiles: edits });
            }}
            isRetrying={save.isPending}
          />
        )}
        <p role="status" className="text-sm text-muted-foreground">
          {save.isSuccess && !changed
            ? t`Saved. Agents see the change from their next request.`
            : ""}
        </p>
      </form>
      <AlertDialog
        open={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Delete {skillName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                The skill and all its files are removed for every agent of
                {scopeName} and the scopes below it. This cannot be undone.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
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
      {moving && scopes.data !== undefined ? (
        <MoveSkillDialog
          skill={skill}
          scopes={scopes.data.scopes}
          discardsEdits={changed}
          onClose={() => {
            setMoving(false);
          }}
          onMoved={(target) => {
            moved.current = true;
            setEdits({});
            void navigate({
              to: "/skills/$scope/$name",
              params: { scope: target.scope.slug, name: target.name },
              replace: true,
            });
          }}
        />
      ) : null}
      <AlertDialog
        open={blocker.status === "blocked"}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Leave without saving?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>Your changes to {skillName} are not saved yet.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Stay on the page</Trans>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                blocker.proceed?.();
              }}
            >
              <Trans>Discard changes and leave</Trans>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}

function TextFileField({
  path,
  value,
  onChange,
}: {
  path: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="font-mono break-all">
        {path}
      </Label>
      <Textarea
        id={id}
        value={value}
        rows={path === SKILL_FILE ? 16 : 8}
        spellCheck={false}
        className="font-mono text-base md:text-sm"
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

function FileSize({ path, size }: { path: string; size: number }) {
  const { t, i18n } = useLingui();
  const formatted = new Intl.NumberFormat(i18n.locale, {
    style: "unit",
    unit: size >= 1024 ? "kilobyte" : "byte",
    maximumFractionDigits: 1,
  }).format(size >= 1024 ? size / 1024 : size);
  return <>{t`${path}, ${formatted}`}</>;
}
