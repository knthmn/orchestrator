import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Page, PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import {
  SKILLS_GUEST_PATH,
  type UnsavedSkillDto,
} from "@/definitions/skill.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { CreateSkillDialog } from "./-skill/CreateSkillDialog";
import { ScopeGroups } from "./-skill/ScopeGroups";
import { useSkillProblemText } from "./-skill/useSkillProblemText";

export const Route = createFileRoute("/_authenticated/skills/")({
  component: SkillsPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Skills`) }] }),
});

function SkillsPage() {
  const mount = SKILLS_GUEST_PATH;
  const list = useQuery(orpc.skills.list.queryOptions());
  const scopeList = useQuery(orpc.scopes.list.queryOptions());
  const scopes = scopeList.data?.scopes;
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const skills = list.data?.skills ?? [];
  const unsaved = list.data?.unsaved ?? [];

  return (
    <Page>
      <PageHeader
        title={<Trans>Skills</Trans>}
        description={
          <Trans>
            Procedures that agents see in their prompt and read from {mount}{" "}
            when a task matches. Each skill belongs to a scope: the agents of
            that scope and the scopes below it see it, and only the agents of
            that scope can change it. When two scopes have a skill with the same
            name, an agent sees the one of the nearest scope.
          </Trans>
        }
        actions={
          <Button
            disabled={scopes === undefined}
            onClick={() => {
              setCreating(true);
            }}
          >
            <Trans>Create skill</Trans>
          </Button>
        }
      />
      {list.isError || scopeList.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The skills could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.isPending || scopes === undefined ? (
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
          <ScopeGroups skills={skills} scopes={scopes} />
          {unsaved.length === 0 ? null : <UnsavedFolders folders={unsaved} />}
        </>
      )}
      {creating && scopes !== undefined ? (
        <CreateSkillDialog
          scopes={scopes}
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(skill) => {
            void navigate({
              to: "/skills/$scope/$name",
              params: { scope: skill.scope.slug, name: skill.name },
            });
          }}
        />
      ) : null}
    </Page>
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
          These folders in {mount} are not saved as skills. Each one says why.
          Agents of the scope of a folder see the reason in their prompt; ask
          one of them to fix or remove the folder.
        </Trans>
      </p>
      <ul className="divide-y rounded-md border">
        {folders.map((folder) => (
          <li
            key={`${folder.scope?.id ?? ""}/${folder.name}`}
            className="space-y-1 px-4 py-3"
          >
            <span className="font-medium break-words">{folder.name}</span>
            {folder.scope === null ? null : (
              <UnsavedScope name={folder.scope.name} />
            )}
            <span className="block text-sm text-destructive">
              {unsaved(folder.problem)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function UnsavedScope({ name }: { name: string }) {
  return (
    <span className="block text-sm text-muted-foreground">
      <Trans>Scope {name}</Trans>
    </span>
  );
}
