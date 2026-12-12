import { useLingui } from "@lingui/react/macro";
import { Link, type LinkOptions, useMatches } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

export interface BreadcrumbData {
  label: ReactNode;
  linkOptions?: LinkOptions;
}

export interface BreadcrumbRendererProps {
  render: (data: BreadcrumbData) => ReactNode;
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    Breadcrumb?: ComponentType<BreadcrumbRendererProps>;
  }
}

export function RouteBreadcrumbs() {
  const { t } = useLingui();
  const crumbs = useMatches({
    select: (matches) =>
      matches.flatMap((match) => {
        const Breadcrumb = match.staticData.Breadcrumb;
        return Breadcrumb === undefined ? [] : [{ id: match.id, Breadcrumb }];
      }),
  });
  if (crumbs.length === 0) return null;
  return (
    <nav
      aria-label={t`Breadcrumb`}
      className="flex h-12 shrink-0 items-center border-b px-4 md:px-8"
    >
      <ol className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        {crumbs.map(({ id, Breadcrumb }, index) => (
          <Breadcrumb
            key={id}
            render={(data) => (
              <BreadcrumbItem
                data={data}
                first={index === 0}
                last={index === crumbs.length - 1}
              />
            )}
          />
        ))}
      </ol>
    </nav>
  );
}

function BreadcrumbItem({
  data,
  first,
  last,
}: {
  data: BreadcrumbData;
  first: boolean;
  last: boolean;
}) {
  return (
    <li className="flex min-w-0 items-center gap-1.5">
      {first ? null : (
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 text-faint rtl:rotate-180"
        />
      )}
      {last ? (
        <span aria-current="page" className="truncate text-foreground">
          {data.label}
        </span>
      ) : data.linkOptions === undefined ? (
        <span className="truncate">{data.label}</span>
      ) : (
        <Link
          {...data.linkOptions}
          className="truncate rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {data.label}
        </Link>
      )}
    </li>
  );
}
