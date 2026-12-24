import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useRef } from "react";

import {
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import {
  clampPage,
  listSearchSchema,
  nextListSort,
  readListSort,
  writeListSort,
} from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { useStableOrder } from "@/components/page/useStableOrder";
import type { PersonDto } from "@/definitions/integration.defn";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { personName } from "../-people/usePeopleLabels";

const PAGE_SIZE = 20;
const NO_PEOPLE: PersonDto[] = [];
const getId = (person: PersonDto) => person.id;

export const Route = createFileRoute("/_authenticated/settings/people/")({
  component: PeoplePage,
  validateSearch: listSearchSchema(["name", "accounts"] as const),
});

function matches(person: PersonDto, q: string): boolean {
  return [
    person.name,
    person.email,
    ...person.accounts.flatMap((account) => [
      account.handle,
      account.email,
      account.externalUserId,
    ]),
  ].some((text) => text?.toLowerCase().includes(q) === true);
}

function PeoplePage() {
  const { t } = useLingui();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const session = authClient.useSession();
  const people = useQuery(orpc.integrations.people.queryOptions());
  const tableRef = useRef<HTMLTableElement>(null);
  const ownId = session.data?.user.id;
  const all = people.data?.people ?? NO_PEOPLE;
  const q = (search.q ?? "").trim().toLowerCase();
  const sort = readListSort(search) ?? {
    key: "name" as const,
    direction: "asc" as const,
  };
  const found = all.filter((person) => matches(person, q));
  const ordered = useStableOrder({
    rows: found,
    getId,
    orderKey: JSON.stringify([q, sort, ownId]),
    sort: (rows) =>
      rows.toSorted((a, b) => {
        const byName = personName(a).localeCompare(personName(b));
        const comparison =
          sort.key === "accounts"
            ? a.accounts.length - b.accounts.length
            : byName;
        return (
          Number(b.id === ownId) - Number(a.id === ownId) ||
          (sort.direction === "asc" ? comparison : -comparison) ||
          byName
        );
      }),
  });
  const page = clampPage(search.page, found.length, PAGE_SIZE);
  const update = (changes: Partial<typeof search>) => {
    void navigate({
      search: { ...search, page: undefined, ...changes },
      replace: true,
      resetScroll: false,
    });
  };
  const ReadError = people.data === undefined ? ErrorState : InlineError;
  return (
    <div className="space-y-6">
      <PageHeader
        title={<Trans>People</Trans>}
        {...(people.data === undefined ? {} : { count: all.length })}
      />
      {people.isError ? (
        <ReadError
          message={
            people.data === undefined ? (
              <Trans>People could not be loaded.</Trans>
            ) : (
              <Trans>People could not be refreshed.</Trans>
            )
          }
          isRetrying={people.isFetching}
          onRetry={() => void people.refetch()}
        />
      ) : null}
      {people.data === undefined ? (
        people.isError ? null : (
          <SkeletonRows label={t`Loading people…`} />
        )
      ) : (
        <div className="@container space-y-3">
          <ListToolbar>
            <ListSearch
              label={t`Search people`}
              placeholder={t`Search people or accounts`}
              value={search.q ?? ""}
              onChange={(value) => {
                update({ q: value || undefined });
              }}
            />
          </ListToolbar>
          {found.length === 0 ? (
            <EmptyState title={<Trans>No matching people.</Trans>} />
          ) : (
            <>
              <DataTable
                caption={t`People`}
                focusRef={tableRef}
                rows={ordered.rows.slice(
                  (page - 1) * PAGE_SIZE,
                  page * PAGE_SIZE,
                )}
                getRowId={getId}
                sort={sort}
                onSort={(key) => {
                  update(writeListSort(nextListSort(sort, key)));
                }}
                columns={[
                  {
                    id: "name",
                    header: t`Person`,
                    sortKey: "name",
                    keepOnMobile: true,
                    cell: (person) => {
                      const name = personName(person);
                      return (
                        <PrimaryCell
                          name={person.id === ownId ? t`${name} (you)` : name}
                          secondary={
                            name === person.email ? undefined : person.email
                          }
                          link={{
                            to: "/settings/people/$personId",
                            params: { personId: person.id },
                          }}
                        />
                      );
                    },
                  },
                  {
                    id: "accounts",
                    header: t`Linked accounts`,
                    sortKey: "accounts",
                    keepOnMobile: true,
                    className: "w-40 @max-[32rem]:w-36",
                    cell: (person) => {
                      const count = person.accounts.length;
                      return count === 0 ? (
                        <span className="text-muted-foreground">
                          <Trans>None</Trans>
                        </span>
                      ) : count === 1 ? (
                        <Trans>1 account</Trans>
                      ) : (
                        <Trans>{count} accounts</Trans>
                      );
                    },
                  },
                ]}
              />
              <TableFooter
                page={page}
                pageSize={PAGE_SIZE}
                total={found.length}
                stale={ordered.stale}
                onResort={ordered.resort}
                tableRef={tableRef}
                onPage={(next) => {
                  update({ page: next === 1 ? undefined : next });
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
