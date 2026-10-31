import { Trans } from "@lingui/react/macro";
import {
  createFileRoute,
  Outlet,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";

import { authClient } from "@/lib/authClient";

import { AppFrame } from "./_authenticated/-frame/AppFrame";

export const Route = createFileRoute("/_authenticated")({
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const navigate = useNavigate();
  const location = useRouterState({
    select: (state) => (state.status === "idle" ? state.location : undefined),
  });
  const pathname = location?.pathname;
  const searchStr = location?.searchStr;
  const hash = location?.hash;
  const { data: authState, isPending } = authClient.useSession();

  useEffect(() => {
    if (isPending) return;
    if (authState?.user) return;
    if (pathname === undefined) return;

    const redirectUrl =
      pathname === "/"
        ? undefined
        : `${pathname}${searchStr ?? ""}${hash ? `#${hash}` : ""}`.replace(
            /^\//,
            "",
          );

    void navigate({
      to: "/signin",
      search: redirectUrl ? { redirectUrl } : {},
      replace: true,
    });
  }, [authState?.user, isPending, hash, pathname, searchStr, navigate]);

  if (isPending) {
    return (
      <div className="flex min-h-svh items-center justify-center text-sm text-muted-foreground">
        <Trans>Loading your dashboard</Trans>
      </div>
    );
  }

  if (!authState?.user) return null;

  return (
    <AppFrame user={authState.user}>
      <Outlet />
    </AppFrame>
  );
}
