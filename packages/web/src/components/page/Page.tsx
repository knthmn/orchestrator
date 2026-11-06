import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

export const pageWidth = "mx-auto w-full max-w-3xl px-4 md:px-6";

export function Page({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(pageWidth, "space-y-6 py-6 md:py-8", className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  above,
  headingProps,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  above?: ReactNode;
  headingProps?: ComponentProps<"h1">;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-start justify-between gap-x-4 gap-y-3",
        className,
      )}
    >
      <div className="min-w-0 flex-1 space-y-1">
        {above}
        <h1
          {...headingProps}
          className={cn(
            "text-xl font-semibold tracking-tight text-balance break-words outline-none",
            headingProps?.className,
          )}
        >
          {title}
        </h1>
        {description === undefined ? null : (
          <p className="text-sm text-pretty break-words text-muted-foreground">
            {description}
          </p>
        )}
        {children}
      </div>
      {actions === undefined ? null : (
        <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
      )}
    </header>
  );
}

export function PageBackLink({
  className,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      className={cn(
        "inline-block text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline",
        className,
      )}
    />
  );
}
