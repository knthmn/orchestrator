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
    <section
      aria-labelledby={headingId}
      className={cn("pt-8 first:pt-0", className)}
    >
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-heading">
          {title}
          {count === undefined ? null : (
            <span className="ms-2 text-sm font-normal text-muted-foreground tabular-nums">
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
