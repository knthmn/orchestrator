import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import * as z from "zod";

import { TableFooter } from "@/components/page/DataTable";
import {
  clampPage,
  listSearchSchema,
  nextListSort,
  scopeFilterSearch,
} from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { Page, PageHeader } from "@/components/page/Page";
import { useStableOrder } from "@/components/page/useStableOrder";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { MultiScopePicker } from "@/components/ui/scope-picker";
import {
  SKILLS_GUEST_PATH,
  type UnsavedSkillDto,
} from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";
import { scopeFilterIds, scopeIdsForSlugs, scopeSlugList } from "@/lib/scopes";

import { FilterToggle } from "./-skill/FilterToggle";
import { filterSkills, skillSortKeys, sortSkills } from "./-skill/skillList";
import { SkillTable, SkillTableSkeleton } from "./-skill/SkillTable";
import { useSkillProblemText } from "./-skill/useSkillProblemText";

export const Route = createFileRoute("/_authenticated/skills/")({
  component: SkillsPage,
  validateSearch: listSearchSchema(skillSortKeys).extend({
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
  const tableRef = useRef<HTMLTableElement>(null);
  const scopeIds = scopeIdsForSlugs(scopes ?? [], search.scope ?? []);
  const ids = scopeFilterIds(scopes ?? [], search.scope);
  const globalOnly = search.global === true;
  const skills = filterSkills(list.data?.skills ?? [], {
    ids,
    query: search.q ?? "",
    globalOnly,
  });
  const sort = {
    key: search.sort ?? "name",
    direction: search.dir ?? (search.sort === "updated" ? "desc" : "asc"),
  } as const;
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
    getId: (skill) => skill.id,
    sort: (rows) => sortSkills(rows, sort),
    orderKey: JSON.stringify([search.q, search.scope, sort, search.global]),
  });
  const page = clampPage(search.page, skills.length, 30);
  const visible = stable.rows.slice((page - 1) * 30, page * 30);
  const setSearch = (update: Partial<typeof search>, replace = false) => {
    void navigate({ to: "/skills", search: { ...search, ...update }, replace });
  };
  const mount = SKILLS_GUEST_PATH;
  const filtered = ids !== undefined || Boolean(search.q) || globalOnly;

  return (
    <Page className="max-w-7xl">
      <PageHeader
        title={<Trans>Skills</Trans>}
        count={list.data === undefined ? undefined : skills.length}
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
        <SkillTableSkeleton />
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
            filtered ? undefined : (
              <Trans>Agents create skills in {mount}.</Trans>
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
                {ids === undefined && !globalOnly ? (
                  <Trans>Clear search</Trans>
                ) : (
                  <Trans>Clear filters</Trans>
                )}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {visible.length === 0 ? null : (
            <SkillTable
              skills={visible}
              filterIds={ids}
              sort={sort}
              focusRef={tableRef}
              onSort={(key) => {
                const next =
                  key === "updated" && sort.key !== "updated"
                    ? ({ key, direction: "desc" } as const)
                    : nextListSort(sort, key);
                setSearch({
                  sort: next.key,
                  dir: next.direction,
                  page: undefined,
                });
              }}
            />
          )}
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
              tableRef={tableRef}
            />
          )}
          {unsaved.length === 0 ? null : <UnsavedFolders folders={unsaved} />}
        </>
      )}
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
