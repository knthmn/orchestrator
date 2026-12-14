import type { CSSProperties, ReactNode } from "react";

import { RouteBreadcrumbs } from "@/components/page/Breadcrumbs";
import { RouteTitle } from "@/components/page/PageTitle";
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
        className="[&_[data-slot=sidebar-container]]:transition-none [&_[data-slot=sidebar-gap]]:transition-none"
        keyboardShortcut={false}
        style={
          {
            "--sidebar-width": "15rem",
            "--sidebar-width-icon": "3.5rem",
          } as CSSProperties
        }
      >
        <AppSidebar user={user} />
        <RouteTitle />
        <SidebarInset>
          <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2 md:px-8">
            <SidebarTrigger className="md:hidden pointer-coarse:size-11" />
            <RouteBreadcrumbs className="flex-1" />
          </header>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
