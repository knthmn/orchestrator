import { AlertTriangleIcon, CheckIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

export type IndicatorState =
  | "working"
  | "attention"
  | "failed"
  | "done"
  | "quiet";

export function StateIndicator({
  state,
  children,
}: {
  state: IndicatorState;
  children: ReactNode;
}) {
  switch (state) {
    case "working":
      return (
        <Badge tone="working">
          <span
            aria-hidden
            className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
          />
          {children}
        </Badge>
      );
    case "attention":
      return (
        <span className="inline-flex items-center gap-1 text-sm font-medium whitespace-nowrap text-attention">
          <AlertTriangleIcon aria-hidden className="size-3.5 shrink-0" />
          {children}
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1 text-sm font-medium whitespace-nowrap text-failed">
          <XIcon aria-hidden className="size-3.5 shrink-0" />
          {children}
        </span>
      );
    case "done":
      return (
        <span className="inline-flex items-center gap-1 text-sm whitespace-nowrap text-success">
          <CheckIcon aria-hidden className="size-3.5 shrink-0" />
          {children}
        </span>
      );
    case "quiet":
      return (
        <span className="text-sm whitespace-nowrap text-muted-foreground">
          {children}
        </span>
      );
  }
}
