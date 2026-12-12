import { Link } from "@tanstack/react-router";
import { cn } from "cn";

import type { ScopeColor } from "@/definitions/scope.defn";

import { ScopeDot } from "./ScopeDot";

export function ScopeLink({
  scope,
  className,
  compact = false,
}: {
  scope: { slug: string; name: string; color?: ScopeColor } | undefined;
  className?: string;
  compact?: boolean;
}) {
  if (scope === undefined) return null;
  return (
    <Link
      to="/scopes/$scope"
      params={{ scope: scope.slug }}
      className={cn(
        "inline-flex items-baseline gap-1.5 underline-offset-4 hover:underline",
        compact && "max-w-full min-w-0",
        className,
      )}
    >
      <ScopeDot color={scope.color} className="self-center" />
      <span
        className={compact ? "min-w-0 truncate" : "min-w-0 break-words"}
        title={scope.name}
      >
        {scope.name}
      </span>
    </Link>
  );
}
