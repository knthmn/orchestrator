import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/dashboard/")({
  beforeLoad: () => {
    return redirect({ to: "/agents", replace: true });
  },
});
