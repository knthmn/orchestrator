import { Trans } from "@lingui/react/macro";
import {
  createFileRoute,
  Outlet,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";

import { authClient } from "@/lib/authClient";

export const Route = createFileRoute("/_authenticated")({
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const navigate = useNavigate();
  const location = useRouterState().location;
  const { data: authState, isPending } = authClient.useSession();

  useEffect(() => {
    if (isPending) return;
    if (authState?.user) return;

    const redirectUrl =
      location.pathname === "/"
        ? undefined
        : `${location.pathname}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`.replace(
            /^\//,
            "",
          );

    void navigate({
      to: "/signin",
      search: redirectUrl ? { redirectUrl } : {},
      replace: true,
    });
  }, [
    authState?.user,
    isPending,
    location.hash,
    location.pathname,
    location.searchStr,
    navigate,
  ]);

  if (isPending) {
    return (
      <div className="flex min-h-svh items-center justify-center text-sm text-muted-foreground">
        <Trans>Loading your dashboard</Trans>
      </div>
    );
  }

  if (!authState?.user) return null;

  return <Outlet />;
}
