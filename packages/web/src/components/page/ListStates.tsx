import { Trans } from "@lingui/react/macro";
import { RefreshCwIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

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
    <div className="flex flex-col items-start gap-3 border-y py-8">
      <p className="text-sm text-pretty">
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
}: {
  message: ReactNode;
  onRetry: () => void;
  isRetrying?: boolean;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 border-y py-6"
    >
      <p className="flex items-center gap-2 text-sm">
        <XIcon aria-hidden className="size-4 shrink-0 text-failed" />
        {message}
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        isPending={isRetrying === true}
      >
        {isRetrying === true ? null : <RefreshCwIcon aria-hidden />}
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}

export function SkeletonRows({
  rows = 3,
  label,
}: {
  rows?: number;
  label: string;
}) {
  return (
    <div role="status" className="divide-y border-y">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} aria-hidden className="flex items-center gap-3 py-3.5">
          <span className="size-7 shrink-0 rounded-md bg-muted motion-safe:animate-pulse" />
          <span className="h-3 w-48 max-w-[50%] rounded bg-muted motion-safe:animate-pulse" />
          <span className="ms-auto h-3 w-16 rounded bg-muted motion-safe:animate-pulse" />
        </div>
      ))}
    </div>
  );
}
