import { Trans } from "@lingui/react/macro";
import { cn } from "cn";
import { RefreshCwIcon, XIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/components/ui/button";

export function EmptyState({
  title,
  description,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-3 border-y py-8">
      <p className="max-w-full text-sm text-pretty [overflow-wrap:anywhere]">
        <span className="font-medium">{title}</span>
        {description === undefined ? null : (
          <>
            {" "}
            <span className="text-muted-foreground">{description}</span>
          </>
        )}
      </p>
      {action}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  isRetrying,
  variant = "section",
}: {
  variant?: "section" | "inline";
  message: ReactNode;
  onRetry: () => void;
  isRetrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-3",
        variant === "inline" ? "gap-2" : "justify-between border-y py-6",
      )}
    >
      <p
        className={cn(
          "flex min-w-0 flex-1 items-start gap-2",
          variant === "inline" ? "text-xs" : "text-sm",
        )}
      >
        <XIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-failed" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{message}</span>
      </p>
      <Button
        variant="outline"
        size={variant === "inline" ? "xs" : "sm"}
        onClick={onRetry}
        isPending={isRetrying === true}
      >
        {isRetrying === true ? null : <RefreshCwIcon aria-hidden />}
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}

export function InlineError(
  props: Omit<ComponentProps<typeof ErrorState>, "variant">,
) {
  return <ErrorState {...props} variant="inline" />;
}

export function SkeletonRows({
  rows = 3,
  label,
  variant = "compact",
}: {
  rows?: number;
  label: string;
  variant?: "compact" | "table" | "prose";
}) {
  return (
    <div role="status" className="divide-y border-y">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          aria-hidden
          className="flex min-h-14 items-center gap-3 py-3"
        >
          {variant === "prose" ? null : (
            <span className="size-8 shrink-0 rounded-md bg-muted motion-safe:animate-pulse" />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <span className="block h-3 w-48 max-w-[75%] rounded bg-muted motion-safe:animate-pulse" />
            {variant === "compact" ? null : (
              <span className="block h-3 w-64 max-w-[90%] rounded bg-muted motion-safe:animate-pulse" />
            )}
          </div>
          {variant === "table" ? (
            <div className="w-40 shrink-0 space-y-2">
              <span className="block h-6 w-20 rounded bg-muted motion-safe:animate-pulse" />
              <span className="block h-3 w-24 rounded bg-muted motion-safe:animate-pulse" />
            </div>
          ) : (
            <span className="ms-auto h-3 w-16 shrink-0 rounded bg-muted motion-safe:animate-pulse" />
          )}
        </div>
      ))}
    </div>
  );
}
