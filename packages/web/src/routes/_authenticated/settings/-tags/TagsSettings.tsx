import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowDownIcon, ArrowUpIcon, EllipsisIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { orpc } from "@/lib/orpc";

import { TagDialog, type TagAction } from "./TagDialog";

const pageSize = 25;

export function TagsSettings() {
  const { t, i18n } = useLingui();
  const tags = useQuery(orpc.agents.listTags.queryOptions());
  const client = useQueryClient();
  const [action, setAction] = useState<TagAction>();
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{
    key: "tag" | "count";
    ascending: boolean;
  }>({ key: "tag", ascending: true });
  const searchId = useId();
  const titleId = useId();
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const filtered = (tags.data ?? [])
    .filter(({ tag }) => tag.includes(filter.trim().toLowerCase()))
    .sort((a, b) => {
      const delta =
        sort.key === "tag"
          ? a.tag.localeCompare(b.tag, i18n.locale)
          : a.count - b.count;
      return sort.ascending ? delta : -delta;
    });
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(last, page);
  const numberFormat = new Intl.NumberFormat(i18n.locale);
  const pageNumber = numberFormat.format(current + 1);
  const pageCount = numberFormat.format(last + 1);
  const selectSort = (key: "tag" | "count") => {
    setSort((prev) => ({
      key,
      ascending: prev.key === key ? !prev.ascending : key === "tag",
    }));
    setPage(0);
  };
  const open = (kind: TagAction["kind"], tag: string) => {
    setNotice("");
    setAction({ kind, tag });
  };

  return (
    <section
      className="min-w-0 space-y-4"
      aria-labelledby={titleId}
      ref={section}
    >
      <h2 className="text-heading" id={titleId} ref={heading} tabIndex={-1}>
        <Trans>Tags</Trans>
      </h2>
      <p role="status" className="sr-only">
        {notice}
      </p>
      {tags.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm">
            <Trans>Tags could not be loaded.</Trans>
          </p>
          <Button
            variant="outline"
            size="sm"
            isPending={tags.isFetching}
            onClick={() => {
              void tags.refetch();
            }}
          >
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : null}
      {tags.isPending ? (
        <div role="status" className="space-y-2">
          <span className="sr-only">
            <Trans>Loading tags…</Trans>
          </span>
          {[0, 1, 2].map((n) => (
            <div
              key={n}
              aria-hidden
              className="h-9 rounded-md bg-muted motion-safe:animate-pulse"
            />
          ))}
        </div>
      ) : null}
      {tags.data?.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No tags yet. Add a tag when you create or edit an agent.
          </Trans>
        </p>
      ) : null}
      {tags.data !== undefined && tags.data.length > 0 ? (
        <>
          <Field className="max-w-xs">
            <FieldLabel htmlFor={searchId}>
              <Trans>Search tags</Trans>
            </FieldLabel>
            <Input
              id={searchId}
              type="search"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            />
          </Field>
          {filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <Trans>No matching tags.</Trans>
            </p>
          ) : (
            <Table aria-labelledby={titleId}>
              <TableHeader>
                <TableRow>
                  {(["tag", "count"] as const).map((key) => (
                    <TableHead
                      key={key}
                      aria-sort={
                        sort.key !== key
                          ? "none"
                          : sort.ascending
                            ? "ascending"
                            : "descending"
                      }
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          selectSort(key);
                        }}
                      >
                        {key === "tag" ? (
                          <Trans>Tag</Trans>
                        ) : (
                          <Trans>Agents</Trans>
                        )}
                        {key !== sort.key ? null : sort.ascending ? (
                          <ArrowUpIcon aria-hidden />
                        ) : (
                          <ArrowDownIcon aria-hidden />
                        )}
                      </Button>
                    </TableHead>
                  ))}
                  <TableHead>
                    <span className="sr-only">
                      <Trans>Actions</Trans>
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered
                  .slice(current * pageSize, (current + 1) * pageSize)
                  .map(({ tag, count }) => (
                    <TableRow key={tag}>
                      <TableCell className="font-medium break-all">
                        {tag}
                      </TableCell>
                      <TableCell>
                        <Link
                          to="/agents"
                          search={{ tag: [tag], show: "all" }}
                          className="inline-flex min-h-6 items-center underline underline-offset-4"
                          aria-label={t`View agents tagged ${tag}: ${count}`}
                        >
                          {numberFormat.format(count)}
                        </Link>
                      </TableCell>
                      <TableCell className="text-end">
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon"
                                className="pointer-coarse:size-11"
                                data-tag-menu={tag}
                                aria-label={t`Actions for ${tag}`}
                              />
                            }
                          >
                            <EllipsisIcon aria-hidden />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() => {
                                open("rename", tag);
                              }}
                            >
                              <Trans>Rename tag</Trans>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => {
                                open("delete", tag);
                              }}
                            >
                              <Trans>Delete tag</Trans>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          )}
          {last > 0 ? (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={current === 0}
                onClick={() => {
                  setPage(current - 1);
                }}
              >
                <Trans>Previous</Trans>
              </Button>
              <span className="text-xs tabular-nums">
                <Trans>
                  Page {pageNumber} of {pageCount}
                </Trans>
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={current === last}
                onClick={() => {
                  setPage(current + 1);
                }}
              >
                <Trans>Next</Trans>
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {action ? (
        <TagDialog
          action={action}
          onClose={() => {
            setAction(undefined);
          }}
          finalFocus={() =>
            section.current?.querySelector<HTMLElement>(
              `[data-tag-menu="${action.tag}"]`,
            ) ?? heading.current
          }
          onSaved={async () => {
            await client.invalidateQueries({ queryKey: orpc.agents.key() });
            setNotice(
              action.kind === "delete" ? t`Tag deleted.` : t`Tag renamed.`,
            );
            setAction(undefined);
          }}
        />
      ) : null}
    </section>
  );
}
