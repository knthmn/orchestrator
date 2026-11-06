import { cn } from "cn";
import { parse } from "cookie-es";
import { type CSSProperties, type ReactNode, useState } from "react";

import {
  SIDEBAR_COOKIE_NAME,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/useIsMobile";

import { AppSidebar } from "./AppSidebar";
import { useCurrentSection } from "./navigation";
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
  const hasPanel = useCurrentSection() !== undefined;
  const isMobile = useIsMobile();

  return (
    <TooltipProvider>
      <SidebarProvider
        defaultOpen={defaultOpen}
        keyboardShortcut={hasPanel || isMobile}
        style={
          {
            "--section-panel-width": "15rem",
            "--sidebar-width": hasPanel
              ? "calc(var(--sidebar-width-icon) + var(--section-panel-width))"
              : "var(--sidebar-width-icon)",
          } as CSSProperties
        }
      >
        <AppSidebar user={user} />
        <SidebarInset>
          <header
            className={cn(
              "flex h-12 shrink-0 items-center border-b px-2",
              !hasPanel && "md:hidden",
            )}
          >
            <SidebarTrigger className="pointer-coarse:size-11" />
          </header>
          <div className="flex flex-1 flex-col">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
