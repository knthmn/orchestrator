import { Link } from "@tanstack/react-router";
import { cn } from "cn";

import type { ScopeColor } from "@/definitions/scope.defn";

import { ScopeDot } from "./ScopeDot";

export function ScopeLink({
  scope,
  className,
}: {
  scope: { slug: string; name: string; color?: ScopeColor } | undefined;
  className?: string;
}) {
  if (scope === undefined) return null;
  return (
    <Link
      to="/scopes/$scope"
      params={{ scope: scope.slug }}
      className={cn(
        "inline-flex items-baseline gap-1.5 underline-offset-4 hover:underline",
        className,
      )}
    >
      <ScopeDot color={scope.color} className="self-center" />
      {scope.name}
    </Link>
  );
}
