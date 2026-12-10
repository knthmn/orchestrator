import { cn } from "cn";
import type { ReactNode } from "react";

export function Badge({
  tone = "muted",
  children,
}: {
  tone?: "muted" | "primary" | "success" | "warning" | "destructive";
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "primary" && "bg-primary/10 text-primary",
        tone === "success" &&
          "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
        tone === "warning" &&
          "bg-amber-500/15 text-amber-800 dark:text-amber-300",
        tone === "destructive" && "bg-destructive/10 text-destructive",
      )}
    >
      {children}
    </span>
  );
}

export function Section({
  id,
  title,
  summary,
  link,
  children,
}: {
  id: string;
  title: ReactNode;
  summary?: ReactNode;
  link?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-4 space-y-3 rounded-xl p-4 ring-1 ring-foreground/10"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="font-medium">
          {title}
          {summary === undefined ? null : (
            <span className="font-normal text-muted-foreground">
              {" "}
              {summary}
            </span>
          )}
        </h3>
        {link}
      </div>
      {children}
    </section>
  );
}

export function Group({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-medium text-muted-foreground uppercase">
        {label}
      </h4>
      <ul className="divide-y rounded-md border">{children}</ul>
    </div>
  );
}

export function Row({
  children,
  detail,
  end,
}: {
  children: ReactNode;
  detail?: ReactNode;
  end?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-1.5 break-words">
          {children}
        </p>
        {detail === undefined ? null : (
          <p className="text-xs break-words text-muted-foreground">{detail}</p>
        )}
      </div>
      {end === undefined ? null : (
        <div className="flex shrink-0 items-center gap-1.5">{end}</div>
      )}
    </li>
  );
}

export const linkClass =
  "text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";
