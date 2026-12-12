import { cn } from "cn";
import { useId, type ReactNode } from "react";

export function Section({
  title,
  count,
  action,
  className,
  children,
}: {
  title: ReactNode;
  count?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={cn("min-w-0", className)}>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h2
          id={headingId}
          className="flex max-w-full min-w-0 flex-wrap items-baseline gap-x-2 text-heading"
        >
          <span className="max-w-full min-w-0 text-balance [overflow-wrap:anywhere]">
            {title}
          </span>
          {count === undefined ? null : (
            <span className="shrink-0 text-sm font-normal text-muted-foreground tabular-nums">
              {count}
            </span>
          )}
        </h2>
        {action}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}
