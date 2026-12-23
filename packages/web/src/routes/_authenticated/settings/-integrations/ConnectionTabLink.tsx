import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { ConnectionTab } from "./connectionTabs";

export function ConnectionTabLink({
  id,
  tab,
  children,
}: {
  id: string;
  tab: ConnectionTab;
  children: ReactNode;
}) {
  return (
    <Link
      to="/settings/integrations/$integrationId"
      params={{ integrationId: id }}
      search={{ tab }}
      className="rounded-sm text-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </Link>
  );
}
