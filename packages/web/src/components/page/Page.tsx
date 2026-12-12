import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

import { ActionsMenu } from "./ActionsMenu";

export const pageWidth = "mx-auto w-full min-w-0 max-w-3xl px-4 md:px-6";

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
  count,
  status,
  identifier,
  description,
  actions,
  menu,
  above,
  headingProps,
  className,
  children,
}: {
  title: ReactNode;
  count?: ReactNode;
  status?: ReactNode;
  identifier?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  menu?: ReactNode;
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
      <div className="min-w-0 grow basis-64 space-y-1">
        {above}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <h1
            {...headingProps}
            className={`text-title ${cn(
              "min-w-0 max-w-full text-balance break-words outline-none",
              headingProps?.className,
            )}`}
          >
            {title}
          </h1>
          {count === undefined ? null : (
            <span className="text-sm text-muted-foreground tabular-nums">
              {count}
            </span>
          )}
          {status}
          {identifier === undefined ? null : (
            <span className="font-mono text-xs break-all text-muted-foreground">
              {identifier}
            </span>
          )}
        </div>
        {description === undefined ? null : (
          <p className="text-sm text-pretty break-words text-muted-foreground">
            {description}
          </p>
        )}
        {children}
      </div>
      {actions === undefined && menu === undefined ? null : (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
          {menu === undefined ? null : <ActionsMenu>{menu}</ActionsMenu>}
        </div>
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
