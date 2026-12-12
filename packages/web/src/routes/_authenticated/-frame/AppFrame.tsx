import { Trans } from "@lingui/react/macro";
import type { CSSProperties, ReactNode } from "react";

import { RouteBreadcrumbs } from "@/components/page/Breadcrumbs";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

import { AppSidebar } from "./AppSidebar";
import type { FrameUser } from "./UserMenu";

export function AppFrame({
  user,
  children,
}: {
  user: FrameUser;
  children: ReactNode;
}) {
  return (
    <TooltipProvider>
      <SidebarProvider
        defaultOpen
        keyboardShortcut={false}
        style={{ "--sidebar-width": "15rem" } as CSSProperties}
      >
        <AppSidebar user={user} />
        <SidebarInset>
          <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2 md:hidden">
            <SidebarTrigger className="pointer-coarse:size-11" />
            <span className="text-sm font-semibold tracking-tight">
              <Trans>Agent Orchestrator</Trans>
            </span>
          </header>
          <RouteBreadcrumbs />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
