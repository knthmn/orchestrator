import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  SKILLS_GUEST_PATH,
  type SkillSummaryDto,
  type UnsavedSkillDto,
} from "@/definitions/skill.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { CreateSkillDialog } from "./-skill/CreateSkillDialog";
import { SkillUpdated } from "./-skill/SkillUpdated";
import { useSkillProblemText } from "./-skill/useSkillProblemText";

export const Route = createFileRoute("/_authenticated/skills/")({
  component: SkillsPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Skills`) }] }),
});

function SkillsPage() {
  const mount = SKILLS_GUEST_PATH;
  const list = useQuery(orpc.skills.list.queryOptions());
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const skills = list.data?.skills ?? [];
  const unsaved = list.data?.unsaved ?? [];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">
          <Trans>Skills</Trans>
        </h1>
        <Button
          onClick={() => {
            setCreating(true);
          }}
        >
          <Trans>Create skill</Trans>
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        <Trans>
          Procedures that every agent sees in its prompt and reads from {mount}
          when a task matches. Agents create and change skills themselves; you
          can edit and delete them here.
        </Trans>
      </p>
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The skills could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the skills</Trans>
        </p>
      ) : skills.length === 0 && unsaved.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No skills yet. Create one, or ask an agent to save a procedure it
            worked out as a skill.
          </Trans>
        </p>
      ) : (
        <>
          {skills.length === 0 ? null : (
            <ul className="divide-y rounded-md border">
              {skills.map((skill) => (
                <SkillItem key={skill.name} skill={skill} />
              ))}
            </ul>
          )}
          {unsaved.length === 0 ? null : <UnsavedFolders folders={unsaved} />}
        </>
      )}
      {creating ? (
        <CreateSkillDialog
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(name) => {
            void navigate({ to: "/skills/$name", params: { name } });
          }}
        />
      ) : null}
    </div>
  );
}

function SkillItem({ skill }: { skill: SkillSummaryDto }) {
  const { problem } = useSkillProblemText();
  return (
    <li>
      <Link
        to="/skills/$name"
        params={{ name: skill.name }}
        className="block space-y-1 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
      >
        <span className="font-medium break-words">{skill.name}</span>
        {skill.description === "" ? null : (
          <span className="block text-sm break-words">{skill.description}</span>
        )}
        {skill.problems.map((code) => (
          <span key={code} className="block text-sm text-destructive">
            {problem(code)}
          </span>
        ))}
        <SkillUpdated skill={skill} />
      </Link>
    </li>
  );
}

function UnsavedFolders({ folders }: { folders: UnsavedSkillDto[] }) {
  const mount = SKILLS_GUEST_PATH;
  const { unsaved } = useSkillProblemText();
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium">
        <Trans>Folders not saved</Trans>
      </h2>
      <p className="text-sm text-muted-foreground">
        <Trans>
          Agents wrote these folders in {mount}, but they are not saved as
          skills. Agents see the reason in their prompt; ask an agent to fix or
          remove the folder.
        </Trans>
      </p>
      <ul className="divide-y rounded-md border">
        {folders.map((folder) => (
          <li key={folder.name} className="space-y-1 px-4 py-3">
            <span className="font-medium break-words">{folder.name}</span>
            <span className="block text-sm text-destructive">
              {unsaved(folder.problem)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
