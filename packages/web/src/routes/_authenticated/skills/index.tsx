import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import * as z from "zod";

import { Page, PageHeader } from "@/components/page/Page";
import { ScopeFilter } from "@/components/scope/ScopeFilter";
import { ScopeLink } from "@/components/scope/ScopeLink";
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
  validateSearch: z.object({ scope: z.string().optional().catch(undefined) }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Skills`) }] }),
});

function SkillsPage() {
  const mount = SKILLS_GUEST_PATH;
  const list = useQuery(orpc.skills.list.queryOptions());
  const scopeList = useQuery(orpc.scopes.list.queryOptions());
  const scopes = scopeList.data?.scopes;
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [creating, setCreating] = useState(false);
  const filterScope = scopes?.find((scope) => scope.slug === search.scope);
  const allSkills = list.data?.skills ?? [];
  const skills =
    search.scope === undefined
      ? allSkills
      : allSkills.filter((skill) => skill.scope.id === filterScope?.id);
  const allUnsaved = list.data?.unsaved ?? [];
  const unsaved =
    search.scope === undefined
      ? allUnsaved
      : allUnsaved.filter(
          (folder) =>
            filterScope !== undefined && folder.scope?.id === filterScope.id,
        );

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
      {scopes === undefined ? null : (
        <ScopeFilter
          scopes={scopes}
          value={search.scope}
          onValueChange={(scope) => {
            void navigate({
              to: "/skills",
              search: scope === undefined ? {} : { scope },
            });
          }}
        />
      )}
      {list.isError || scopeList.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The skills could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.isPending || scopes === undefined ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the skills</Trans>
        </p>
      ) : search.scope !== undefined &&
        skills.length === 0 &&
        unsaved.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No skills in this scope. Choose another scope, or create one.
          </Trans>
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
          <ScopeGroups skills={skills} allSkills={allSkills} scopes={scopes} />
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
              <UnsavedScope scope={folder.scope} />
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

function UnsavedScope({ scope }: { scope: { slug: string; name: string } }) {
  return (
    <span className="block text-sm text-muted-foreground">
      <Trans>
        Scope <ScopeLink scope={scope} />
      </Trans>
    </span>
  );
}
