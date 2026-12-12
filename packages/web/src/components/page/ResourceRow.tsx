import { Link, type LinkProps } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronRightIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function ResourceList({ children }: { children: ReactNode }) {
  return <ul className="divide-y border-y">{children}</ul>;
}

export function ResourceRow({
  icon: Icon,
  label,
  summary,
  link,
  summaryClassName,
}: {
  icon?: LucideIcon;
  label: ReactNode;
  summary?: ReactNode;
  link: LinkProps;
  summaryClassName?: string;
}) {
  return (
    <li>
      <Link
        {...link}
        className="flex min-h-12 items-center gap-3 py-3 outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {Icon === undefined ? null : (
          <Icon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        )}
        <span className="shrink-0 text-sm font-medium sm:w-28">{label}</span>
        <span
          className={cn(
            "min-w-0 flex-1 text-sm break-words text-muted-foreground",
            summaryClassName,
          )}
          title={typeof summary === "string" ? summary : undefined}
        >
          {summary}
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-faint" />
      </Link>
    </li>
  );
}
