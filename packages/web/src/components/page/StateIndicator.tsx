import { AlertTriangleIcon, CheckIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

export type IndicatorState =
  | "working"
  | "attention"
  | "failed"
  | "done"
  | "quiet";

const tones = {
  working: "working",
  attention: "attention",
  failed: "failed",
  done: "success",
  quiet: "neutral",
} as const;

export function StateIndicator({
  state,
  children,
}: {
  state: IndicatorState;
  children: ReactNode;
}) {
  return (
    <Badge
      tone={tones[state]}
      data-state={state}
      className="h-6 align-middle text-sm leading-5"
    >
      {state === "working" ? (
        <span
          aria-hidden
          className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
        />
      ) : state === "attention" ? (
        <AlertTriangleIcon aria-hidden />
      ) : state === "failed" ? (
        <XIcon aria-hidden />
      ) : state === "done" ? (
        <CheckIcon aria-hidden />
      ) : null}
      {children}
    </Badge>
  );
}
