import { cn } from "cn";

import type { ScopeColor } from "@/definitions/scope.defn";

const DOT_COLORS: Record<ScopeColor, string> = {
  gray: "bg-tint-gray",
  violet: "bg-tint-violet",
  pink: "bg-tint-pink",
  teal: "bg-tint-teal",
  olive: "bg-tint-olive",
  sand: "bg-tint-sand",
};

export function ScopeDot({
  color,
  className,
}: {
  color: ScopeColor | undefined;
  className?: string | undefined;
}) {
  if (color === undefined) return null;
  return (
    <span
      data-slot="scope-dot"
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        DOT_COLORS[color],
        className,
      )}
    />
  );
}
