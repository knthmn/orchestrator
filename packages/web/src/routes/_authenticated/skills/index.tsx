import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import * as z from "zod";

import { TableFooter } from "@/components/page/DataTable";
import { clampPage, listSearchSchema } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { Page, PageHeader } from "@/components/page/Page";
import { useStableOrder } from "@/components/page/useStableOrder";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { ScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  SKILLS_GUEST_PATH,
  type UnsavedSkillDto,
  type SkillSummaryDto,
} from "@/definitions/skill.defn";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { CreateSkillDialog } from "./-skill/CreateSkillDialog";
import { ScopeGroups } from "./-skill/ScopeGroups";
import { filterSkills, skillScopeIds } from "./-skill/skillList";
import { useSkillProblemText } from "./-skill/useSkillProblemText";

export const Route = createFileRoute("/_authenticated/skills/")({
  component: SkillsPage,
  validateSearch: listSearchSchema(["name", "updated"]).extend({
    scope: z.string().optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Skills`) }] }),
});

function SkillsPage() {
  const { t } = useLingui();
  const list = useQuery(orpc.skills.list.queryOptions());
  const scopeList = useQuery(orpc.scopes.list.queryOptions());
  const scopes = scopeList.data?.scopes;
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [creating, setCreating] = useState(false);
  const filterScope = scopes?.find((scope) => scope.slug === search.scope);
  const allSkills = list.data?.skills ?? [];
  const ids = skillScopeIds(scopes ?? [], search.scope);
  const skills = filterSkills(allSkills, ids, search.q ?? "");
  const unsaved = (list.data?.unsaved ?? []).filter(
    (folder) =>
      (folder.scope === null
        ? search.scope === undefined
        : ids.has(folder.scope.id)) &&
      folder.name
        .toLocaleLowerCase()
        .includes((search.q ?? "").trim().toLocaleLowerCase()),
  );
  const stable = useStableOrder({
    rows: skills,
    getId: (skill: SkillSummaryDto) => skill.id,
    sort: (rows) =>
      rows.toSorted((a, b) => {
        const order =
          search.sort === "updated"
            ? b.updatedAt.getTime() - a.updatedAt.getTime()
            : a.name.localeCompare(b.name);
        return order || a.id.localeCompare(b.id);
      }),
    orderKey: JSON.stringify([search.q, search.scope, search.sort]),
  });
  const page = clampPage(search.page, skills.length, 30);
  const visible = stable.rows.slice((page - 1) * 30, page * 30);
  const setSearch = (update: Partial<typeof search>, replace = false) => {
    void navigate({ to: "/skills", search: { ...search, ...update }, replace });
  };
  const filtered = search.scope !== undefined || Boolean(search.q);

  return (
    <Page>
      <PageHeader
        title={<Trans>Skills</Trans>}
        count={skills.length}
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
      <ListToolbar>
        <ListSearch
          value={search.q ?? ""}
          label={t`Search skills`}
          placeholder={t`Search skills`}
          onChange={(q) => {
            setSearch({ q: q || undefined, page: undefined }, true);
          }}
        />
        <ScopePicker
          variant="filter"
          scopes={scopes ?? []}
          value={filterScope?.id ?? null}
          onValueChange={(id) => {
            setSearch({
              scope: scopes?.find((scope) => scope.id === id)?.slug,
              page: undefined,
            });
          }}
        />
        <SearchableSelect
          variant="filter"
          label={t`Sort`}
          value={search.sort ?? "name"}
          options={[
            { value: "name", label: t`Name` },
            { value: "updated", label: t`Recently updated` },
          ]}
          onValueChange={(value) => {
            setSearch({
              sort: value === "updated" ? "updated" : "name",
              page: undefined,
            });
          }}
        />
      </ListToolbar>
      {(list.isError || scopeList.isError) &&
      list.data !== undefined &&
      scopes !== undefined ? (
        <InlineError
          message={<Trans>The skills could not be refreshed.</Trans>}
          onRetry={() => {
            void list.refetch();
            void scopeList.refetch();
          }}
          isRetrying={list.isFetching || scopeList.isFetching}
        />
      ) : null}
      {(list.isError && list.data === undefined) ||
      (scopeList.isError && scopes === undefined) ? (
        <ErrorState
          message={<Trans>The skills could not be loaded.</Trans>}
          onRetry={() => {
            void list.refetch();
            void scopeList.refetch();
          }}
          isRetrying={list.isFetching || scopeList.isFetching}
        />
      ) : list.isPending || scopes === undefined ? (
        <SkeletonRows label={t`Loading skills`} />
      ) : skills.length === 0 && unsaved.length === 0 ? (
        <EmptyState
          title={
            filtered ? (
              <Trans>No matching skills</Trans>
            ) : (
              <Trans>No skills yet</Trans>
            )
          }
          description={
            filtered ? (
              <Trans>Change the search or scope filter.</Trans>
            ) : (
              <Trans>Create a skill to share a procedure with agents.</Trans>
            )
          }
          action={
            filtered ? (
              <Button
                variant="outline"
                onClick={() => {
                  void navigate({ to: "/skills", search: {} });
                }}
              >
                <Trans>Clear filters</Trans>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <ScopeGroups skills={visible} allSkills={allSkills} scopes={scopes} />
          {skills.length === 0 ? null : (
            <TableFooter
              page={page}
              pageSize={30}
              total={skills.length}
              onPage={(next) => {
                setSearch({ page: next });
              }}
              stale={stable.stale}
              onResort={stable.resort}
            />
          )}
          {unsaved.length === 0 ? null : <UnsavedFolders folders={unsaved} />}
        </>
      )}
      {creating && scopes !== undefined ? (
        <CreateSkillDialog
          scopes={scopes}
          defaultScopeId={
            filterScope?.id ??
            scopes.find((scope) => scope.parentId === null)?.id ??
            ""
          }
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
      <ul className="divide-y border-y">
        {folders.map((folder) => (
          <li
            key={`${folder.scope?.id ?? ""}/${folder.name}`}
            className="space-y-1 py-3"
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
