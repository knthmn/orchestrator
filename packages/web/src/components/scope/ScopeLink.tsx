import { Link } from "@tanstack/react-router";
import { cn } from "cn";

export function ScopeLink({
  scope,
  className,
}: {
  scope: { slug: string; name: string } | undefined;
  className?: string;
}) {
  if (scope === undefined) return null;
  return (
    <Link
      to="/scopes/$scope"
      params={{ scope: scope.slug }}
      className={cn("underline-offset-4 hover:underline", className)}
    >
      {scope.name}
    </Link>
  );
}
