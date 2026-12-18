import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import * as z from "zod";

import { TableFooter } from "@/components/page/DataTable";
import {
  clampPage,
  listSearchSchema,
  scopeFilterSearch,
} from "@/components/page/listSearch";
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
import { MultiScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  SKILLS_GUEST_PATH,
  type UnsavedSkillDto,
} from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";
import {
  scopeFilterIds,
  scopeIdsForSlugs,
  scopeSlugList,
  sortedScopes,
} from "@/lib/scopes";

import { CreateSkillDialog } from "./-skill/CreateSkillDialog";
import { FilterToggle } from "./-skill/FilterToggle";
import { ScopeGroups } from "./-skill/ScopeGroups";
import {
  filterSkills,
  type SkillEntry,
  skillEntries,
} from "./-skill/skillList";
import { useSkillProblemText } from "./-skill/useSkillProblemText";

export const Route = createFileRoute("/_authenticated/skills/")({
  component: SkillsPage,
  validateSearch: listSearchSchema(["name", "updated"]).extend({
    scope: scopeFilterSearch,
    global: z.literal(true).optional().catch(undefined),
  }),
});

function SkillsPage() {
  const { t } = useLingui();
  const list = useQuery(orpc.skills.list.queryOptions());
  const scopeList = useQuery(orpc.scopes.list.queryOptions());
  const scopes = scopeList.data?.scopes;
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [creating, setCreating] = useState(false);
  const scopeIds = scopeIdsForSlugs(scopes ?? [], search.scope ?? []);
  const allSkills = list.data?.skills ?? [];
  const ids = scopeFilterIds(scopes ?? [], search.scope);
  const globalOnly = search.global === true;
  const skills = filterSkills(
    skillEntries(allSkills, { globalOnly }),
    ids,
    search.q ?? "",
  );
  const unsaved = (globalOnly ? [] : (list.data?.unsaved ?? [])).filter(
    (folder) =>
      (folder.scope === null
        ? ids === undefined
        : ids === undefined || ids.has(folder.scope.id)) &&
      folder.name
        .toLocaleLowerCase()
        .includes((search.q ?? "").trim().toLocaleLowerCase()),
  );
  const stable = useStableOrder({
    rows: skills,
    getId: (entry: SkillEntry) => entry.key,
    sort: (rows) =>
      rows.toSorted((a, b) => {
        const order =
          search.sort === "updated"
            ? b.skill.updatedAt.getTime() - a.skill.updatedAt.getTime()
            : a.skill.name.localeCompare(b.skill.name);
        return order || a.key.localeCompare(b.key);
      }),
    orderKey: JSON.stringify([
      search.q,
      search.scope,
      search.sort,
      search.global,
    ]),
  });
  const page = clampPage(search.page, skills.length, 30);
  const visible = stable.rows.slice((page - 1) * 30, page * 30);
  const setSearch = (update: Partial<typeof search>, replace = false) => {
    void navigate({ to: "/skills", search: { ...search, ...update }, replace });
  };
  const filtered = ids !== undefined || Boolean(search.q) || globalOnly;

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
        <FilterToggle
          pressed={globalOnly}
          onPressedChange={(pressed) => {
            setSearch({ global: pressed ? true : undefined, page: undefined });
          }}
        >
          <Trans>Global</Trans>
        </FilterToggle>
        <SearchableSelect<"name" | "updated">
          variant="filter"
          search={false}
          required
          label={t`Sort`}
          value={search.sort ?? "name"}
          options={[
            { value: "name", label: t`Name` },
            { value: "updated", label: t`Recently updated` },
          ]}
          onValueChange={(sort) => {
            setSearch({ sort, page: undefined });
          }}
        />
        <MultiScopePicker
          className="w-60 max-w-full"
          scopes={scopes ?? []}
          value={scopeIds}
          onValueChange={(next) => {
            const slugs = scopeSlugList(scopes ?? [], next);
            setSearch({
              scope: slugs.length === 0 ? undefined : slugs,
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
              <Trans>Change the search or filters.</Trans>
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
          <ScopeGroups entries={visible} scopes={scopes} />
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
            (scopeIds.length === 1 ? scopeIds[0] : undefined) ??
            sortedScopes(scopes)[0]?.id ??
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
