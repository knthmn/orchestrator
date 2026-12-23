import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { AlertTriangleIcon } from "lucide-react";
import type { RefObject } from "react";

import {
  type DataColumn,
  DataTable,
  PrimaryCell,
} from "@/components/page/DataTable";
import type { ListSort } from "@/components/page/listSearch";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { RelativeTime } from "@/components/ui/relative-time";
import type { SkillSummaryDto } from "@/definitions/skill.defn";

import { GlobalLabel } from "./GlobalLabel";
import { type SkillSortKey, summarizeUsedBy } from "./skillList";
import { useSkillProblemText } from "./useSkillProblemText";

type FilterIds = ReadonlySet<string> | undefined;

function useSkillColumns(
  filterIds: FilterIds,
): DataColumn<SkillSummaryDto, SkillSortKey>[] {
  const { t } = useLingui();
  return [
    {
      id: "skill",
      header: t`Skill`,
      sortKey: "name",
      keepOnMobile: true,
      cell: (skill) => <SkillCell skill={skill} filterIds={filterIds} />,
    },
    {
      id: "scope",
      header: t`Owner`,
      sortKey: "scope",
      className: "w-44",
      cell: (skill) => <ScopeLink scope={skill.scope} compact />,
    },
    {
      id: "used",
      header: t`Used by`,
      className: "w-56",
      cell: (skill) =>
        skill.publishedAt === null ? null : (
          <span
            className="block truncate text-muted-foreground"
            title={skill.usedBy.map((used) => used.scope.name).join(", ")}
          >
            {skill.usedBy.length === 0 ? (
              <Trans>No other scope</Trans>
            ) : (
              <UsedByText usedBy={skill.usedBy} filterIds={filterIds} />
            )}
          </span>
        ),
    },
    {
      id: "updated",
      header: t`Updated`,
      sortKey: "updated",
      visibleFrom: "lg",
      className: "w-28",
      cell: (skill) => (
        <span className="whitespace-nowrap text-muted-foreground">
          <RelativeTime date={skill.updatedAt} />
        </span>
      ),
    },
  ];
}

export function SkillTable({
  skills,
  filterIds,
  sort,
  onSort,
  focusRef,
}: {
  skills: SkillSummaryDto[];
  filterIds: FilterIds;
  sort: ListSort<SkillSortKey>;
  onSort: (key: SkillSortKey) => void;
  focusRef: RefObject<HTMLTableElement | null>;
}) {
  const { t } = useLingui();
  return (
    <DataTable
      caption={t`Skills`}
      columns={useSkillColumns(filterIds)}
      rows={skills}
      getRowId={(skill) => skill.id}
      sort={sort}
      onSort={onSort}
      focusRef={focusRef}
    />
  );
}

const skeletonRows = [1, 2, 3, 4, 5];

export function SkillTableSkeleton() {
  const { t } = useLingui();
  const columns = useSkillColumns(undefined).map(
    (column): DataColumn<number, SkillSortKey> => ({
      ...column,
      cell: () =>
        column.id === "skill" ? (
          <div className="space-y-2 py-1">
            <SkeletonBar className="w-40" />
            <SkeletonBar className="w-64" />
          </div>
        ) : column.id === "used" ? null : (
          <SkeletonBar className="w-16" />
        ),
    }),
  );
  return (
    <div role="status">
      <span className="sr-only">{t`Loading skills`}</span>
      <div aria-hidden>
        <DataTable
          caption={t`Skills`}
          columns={columns}
          rows={skeletonRows}
          getRowId={String}
        />
      </div>
    </div>
  );
}

function SkeletonBar({ className }: { className: string }) {
  return (
    <span
      className={cn(
        "block h-3 max-w-full rounded bg-muted motion-safe:animate-pulse",
        className,
      )}
    />
  );
}

function SkillCell({
  skill,
  filterIds,
}: {
  skill: SkillSummaryDto;
  filterIds: FilterIds;
}) {
  const { problem } = useSkillProblemText();
  const code = skill.problems[0];
  return (
    <div className="min-w-0 @max-[32rem]:py-1.5">
      <PrimaryCell
        link={{
          to: "/skills/$scope/$name",
          params: { scope: skill.scope.slug, name: skill.name },
        }}
        name={
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate" title={skill.name}>
              {skill.name}
            </span>
            {skill.publishedAt === null ? null : <GlobalLabel />}
          </span>
        }
        secondary={
          code === undefined ? (
            skill.description
          ) : (
            <span className="flex min-w-0 items-center gap-1">
              <span className="truncate" title={problem(code)}>
                {problem(code)}
              </span>
              <AlertTriangleIcon
                aria-hidden
                className="size-3 shrink-0 text-attention"
              />
            </span>
          )
        }
      />
      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground @min-[32rem]:hidden">
        <ScopeDot color={skill.scope.color} />
        <span className="min-w-0 truncate">{skill.scope.name}</span>
        {skill.publishedAt === null ? null : skill.usedBy.length === 0 ? (
          <span className="shrink-0 ps-1.5">
            <Trans>Used by no other scope</Trans>
          </span>
        ) : (
          <span className="min-w-0 shrink-[2] truncate ps-1.5">
            <Trans>
              Used by <UsedByText usedBy={skill.usedBy} filterIds={filterIds} />
            </Trans>
          </span>
        )}
      </div>
    </div>
  );
}

function UsedByText({
  usedBy,
  filterIds,
}: {
  usedBy: SkillSummaryDto["usedBy"];
  filterIds: FilterIds;
}) {
  const summary = summarizeUsedBy(usedBy, filterIds);
  const names = summary.names.join(", ");
  const more = summary.more;
  return more === 0 ? (
    names
  ) : (
    <Trans>
      {names} and {more} more
    </Trans>
  );
}
