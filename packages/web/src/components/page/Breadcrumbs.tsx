import type { I18n, MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import {
  type QueryFunction,
  type QueryKey,
  skipToken,
  useQueries,
} from "@tanstack/react-query";
import { Link, type LinkOptions, useMatches } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";

export interface Crumb {
  label: string | undefined;
  fallback: string;
  linkOptions?: LinkOptions;
}

export interface CrumbMatch {
  params: Record<string, string>;
  search: Record<string, unknown>;
}

export interface CrumbContext<TData> extends CrumbMatch {
  i18n: I18n;
  data: TData | undefined;
}

export interface CrumbQuery<TData> {
  queryKey: QueryKey;
  queryFn: QueryFunction<TData>;
}

export interface RouteCrumbs {
  query: ((match: CrumbMatch) => CrumbQuery<unknown>) | undefined;
  crumbs: (context: CrumbContext<unknown>) => Crumb[];
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    crumbs?: RouteCrumbs;
  }
}

export function routeCrumbs<TData>(definition: {
  query: (match: CrumbMatch) => CrumbQuery<TData>;
  crumbs: (context: CrumbContext<TData>) => Crumb[];
}): RouteCrumbs {
  return {
    query: definition.query,
    crumbs: (context) =>
      definition.crumbs({
        ...context,
        data: context.data as TData | undefined,
      }),
  };
}

export function staticCrumb(
  label: MessageDescriptor,
  linkOptions?: LinkOptions,
): RouteCrumbs {
  return {
    query: undefined,
    crumbs: ({ i18n }) => {
      const text = i18n._(label);
      return [
        linkOptions === undefined
          ? { label: text, fallback: text }
          : { label: text, fallback: text, linkOptions },
      ];
    },
  };
}

export interface RouteCrumb extends Crumb {
  key: string;
  record: boolean;
}

export function useRouteCrumbs(): RouteCrumb[] {
  const { i18n } = useLingui();
  const matches = useMatches({
    select: (all) =>
      all.flatMap((match) => {
        const crumbs = match.staticData.crumbs;
        return crumbs === undefined
          ? []
          : [
              {
                id: match.id,
                crumbs,
                params: match.params as Record<string, string>,
                search: match.search,
              },
            ];
      }),
  });
  const results = useQueries({
    queries: matches.map(
      (match) =>
        match.crumbs.query?.(match) ?? {
          queryKey: ["route-crumbs", match.id],
          queryFn: skipToken,
        },
    ),
  });
  return matches.flatMap((match, index) => {
    const result = results[index];
    return match.crumbs
      .crumbs({ ...match, i18n, data: result?.data })
      .map((crumb: Crumb, position: number) => ({
        ...crumb,
        key: `${match.id}:${String(position)}`,
        record: match.crumbs.query !== undefined,
        label:
          crumb.label ??
          (result?.isError === true ? crumb.fallback : undefined),
      }));
  });
}

export function RouteBreadcrumbs({ className }: { className?: string }) {
  const { t } = useLingui();
  const crumbs = useRouteCrumbs();
  if (crumbs.length === 0) return null;
  const mobileFirst = Math.max(crumbs.length - 2, 0);
  return (
    <nav aria-label={t`Breadcrumb`} className={cn("min-w-0", className)}>
      <ol className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        {crumbs.map((crumb, index) => (
          <BreadcrumbItem
            key={crumb.key}
            crumb={crumb}
            chevron={index > 0}
            mobileChevron={index > mobileFirst}
            mobileHidden={index < mobileFirst}
            last={index === crumbs.length - 1}
          />
        ))}
      </ol>
    </nav>
  );
}

function BreadcrumbItem({
  crumb,
  chevron,
  mobileChevron,
  mobileHidden,
  last,
}: {
  crumb: Crumb;
  chevron: boolean;
  mobileChevron: boolean;
  mobileHidden: boolean;
  last: boolean;
}) {
  const label =
    crumb.label === undefined ? (
      <>
        <span
          aria-hidden
          className="block h-3 w-24 rounded bg-muted motion-safe:animate-pulse"
        />
        <span className="sr-only">{crumb.fallback}</span>
      </>
    ) : (
      crumb.label
    );
  return (
    <li
      className={cn(
        "flex min-w-0 items-center gap-1.5",
        mobileHidden && "max-md:hidden",
      )}
    >
      {chevron ? (
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-faint rtl:rotate-180",
            !mobileChevron && "max-md:hidden",
          )}
        />
      ) : null}
      {last ? (
        <span aria-current="page" className="truncate text-foreground">
          {label}
        </span>
      ) : crumb.linkOptions === undefined ? (
        <span className="truncate">{label}</span>
      ) : (
        <Link
          {...crumb.linkOptions}
          activeOptions={{ exact: true }}
          className="truncate rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {label}
        </Link>
      )}
    </li>
  );
}
