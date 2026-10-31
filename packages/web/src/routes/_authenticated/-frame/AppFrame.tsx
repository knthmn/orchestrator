import { parse } from "cookie-es";
import { type ReactNode, useState } from "react";

import {
  SIDEBAR_COOKIE_NAME,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

import { AppSidebar } from "./AppSidebar";
import type { FrameUser } from "./UserMenu";

function readSidebarOpen() {
  return parse(document.cookie)[SIDEBAR_COOKIE_NAME] !== "false";
}

export function AppFrame({
  user,
  children,
}: {
  user: FrameUser;
  children: ReactNode;
}) {
  const [defaultOpen] = useState(readSidebarOpen);

  return (
    <TooltipProvider>
      <SidebarProvider defaultOpen={defaultOpen}>
        <AppSidebar user={user} />
        <SidebarInset>
          <header className="flex h-12 shrink-0 items-center border-b px-2">
            <SidebarTrigger className="pointer-coarse:size-11" />
          </header>
          <div className="flex flex-1 flex-col">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
