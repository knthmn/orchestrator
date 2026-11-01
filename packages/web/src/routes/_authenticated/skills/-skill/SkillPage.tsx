import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";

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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  SKILL_FILE,
  SKILL_MAX_MIB,
  type SkillDto,
} from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

import { SkillUpdated } from "./SkillUpdated";
import { useSkillProblemText } from "./useSkillProblemText";

export function SkillPageStatus({ failed }: { failed: boolean }) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-2 px-4 py-6">
      {failed ? (
        <>
          <p role="alert" className="text-sm text-destructive">
            <Trans>
              The skill could not be loaded. It may have been deleted.
            </Trans>
          </p>
          <Link to="/skills" className="text-sm underline">
            <Trans>Back to the skills</Trans>
          </Link>
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the skill</Trans>
        </p>
      )}
    </div>
  );
}

export function SkillPage({ skill }: { skill: SkillDto }) {
  const { t, i18n } = useLingui();
  const { problem } = useSkillProblemText();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState(false);
  const textFiles = skill.files.filter((file) => file.text !== null);
  const otherFiles = skill.files.filter((file) => file.text === null);
  const changed = Object.keys(edits).length > 0;
  const skillName = skill.name;
  const maxSize = new Intl.NumberFormat(i18n.locale).format(SKILL_MAX_MIB);

  const save = useMutation(
    orpc.skills.save.mutationOptions({
      onSuccess: async (saved, sent) => {
        queryClient.setQueryData(
          orpc.skills.get.queryKey({ input: { name: saved.name } }),
          saved,
        );
        setEdits((current) =>
          Object.fromEntries(
            Object.entries(current).filter(
              ([path, value]) => sent.textFiles[path] !== value,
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
    shouldBlockFn: () => changed && !remove.isSuccess,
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
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-lg font-semibold break-words">{skill.name}</h1>
          {skill.description === "" ? null : (
            <p className="text-sm break-words">{skill.description}</p>
          )}
          <SkillUpdated skill={skill} />
        </div>
        <Button
          variant="outline"
          onClick={() => {
            remove.reset();
            setDeleting(true);
          }}
        >
          <Trans>Delete skill</Trans>
        </Button>
      </header>
      {skill.problems.length === 0 ? null : (
        <div className="space-y-1 rounded-md border border-destructive p-3 text-sm text-destructive">
          {skill.problems.map((code) => (
            <p key={code}>{problem(code)}</p>
          ))}
          <p>
            <Trans>Agents still see the skill, with these problems.</Trans>
          </p>
        </div>
      )}
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ name: skill.name, textFiles: edits });
        }}
      >
        {textFiles.map((file) => (
          <TextFileField
            key={file.path}
            path={file.path}
            value={edits[file.path] ?? file.text ?? ""}
            onChange={(value) => {
              setEdits((current) => ({ ...current, [file.path]: value }));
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
                <li key={file.path}>
                  <FileSize path={file.path} size={file.size} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {saveError === undefined ? null : (
          <p role="alert" className="text-sm text-destructive">
            {saveError}
          </p>
        )}
        <p role="status" className="text-sm text-muted-foreground">
          {save.isSuccess && !changed
            ? t`Saved. Agents see the change from their next request.`
            : ""}
        </p>
        <div className="flex gap-2">
          <Button type="submit" isPending={save.isPending}>
            <Trans>Save skill</Trans>
          </Button>
          {changed ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEdits({});
              }}
            >
              <Trans>Discard changes</Trans>
            </Button>
          ) : null}
        </div>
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
                The skill and all its files are removed for every agent. This
                cannot be undone.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>The skill could not be deleted. Try again.</Trans>
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Keep skill</Trans>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              isPending={remove.isPending}
              onClick={() => {
                remove.mutate({ name: skill.name });
              }}
            >
              <Trans>Delete skill</Trans>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
    </div>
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
      <Label htmlFor={id} className="font-mono">
        {path}
      </Label>
      <Textarea
        id={id}
        value={value}
        rows={path === SKILL_FILE ? 16 : 8}
        spellCheck={false}
        className="font-mono text-sm"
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
