import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  WorkflowIcon,
} from "lucide-react";

import { useAttention } from "@/components/agent-attention/useAttention";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSignOut } from "@/lib/useSignOut";

import {
  type FramePage,
  pageGroups,
  settingsPage,
  useIsPageActive,
} from "./navigation";
import { type FrameUser, UserMenu } from "./UserMenu";

export function AppSidebar({ user }: { user: FrameUser }) {
  const { t } = useLingui();
  const signOut = useSignOut();
  const { isMobile, setOpenMobile, open, toggleSidebar } = useSidebar();
  const collapsed = !isMobile && !open;
  const label = open ? t`Collapse sidebar` : t`Expand sidebar`;
  const Icon = open ? PanelLeftCloseIcon : PanelLeftOpenIcon;
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="h-14 shrink-0 flex-row items-center justify-between px-3 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 max-md:px-4 md:pointer-coarse:h-17">
        {!collapsed && (
          <div className="flex min-w-0 items-center gap-2.5 text-[0.9375rem] font-semibold tracking-tight text-foreground">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <WorkflowIcon aria-hidden className="size-3.5" />
            </span>
            <span className="truncate">
              <Trans>Agent Orchestrator</Trans>
            </span>
          </div>
        )}
        {!isMobile && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-expanded={open}
                  aria-label={label}
                  onClick={toggleSidebar}
                  className="aria-expanded:bg-transparent aria-expanded:hover:bg-muted pointer-coarse:size-11"
                />
              }
            >
              <Icon aria-hidden strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent role="tooltip" side="right">
              {label}
            </TooltipContent>
          </Tooltip>
        )}
      </SidebarHeader>
      <SidebarContent className="px-3 group-data-[collapsible=icon]:overflow-y-auto group-data-[collapsible=icon]:px-2.5 pointer-coarse:group-data-[collapsible=icon]:px-1">
        <nav
          aria-label={t`Main`}
          className="flex flex-auto flex-col justify-between gap-4 pb-3"
        >
          <div className="flex flex-col gap-5">
            {pageGroups.map((group) => (
              <ul key={group[0]?.to} className="flex flex-col gap-0.5 md:gap-1">
                {group.map((page) => (
                  <NavItem key={page.to} page={page} onNavigate={close} />
                ))}
              </ul>
            ))}
          </div>
          <ul className="flex flex-col gap-0.5 md:gap-1">
            <NavItem page={settingsPage} onNavigate={close} />
          </ul>
        </nav>
      </SidebarContent>
      <SidebarFooter className="shrink-0 border-t px-3 py-2 group-data-[collapsible=icon]:px-1">
        <UserMenu
          collapsed={collapsed}
          user={user}
          onSignOut={() => {
            void signOut();
          }}
        />
      </SidebarFooter>
    </Sidebar>
  );
}

function useAttentionCount(page: FramePage) {
  const { t } = useLingui();
  const attention = useAttention();
  const total = attention.data?.entries.length ?? 0;
  const count = page.to === "/agents" ? total : 0;
  return {
    count,
    label:
      count === 0
        ? ""
        : t`${plural(count, { one: "# needs attention", other: "# need attention" })}`,
  };
}

const itemClass =
  "flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground";

function NavItem({
  page,
  onNavigate,
}: {
  page: FramePage;
  onNavigate: () => void;
}) {
  const { t } = useLingui();
  const isPageActive = useIsPageActive();
  const badge = useAttentionCount(page);
  const name = t(page.label);
  const isActive = isPageActive(page);
  const { isMobile, open } = useSidebar();
  const collapsed = !isMobile && !open;
  const label = badge.count === 0 ? name : `${name}, ${badge.label}`;

  const link = (
    <Link
      to={page.to}
      aria-label={label}
      aria-current={isActive ? "page" : undefined}
      onClick={onNavigate}
      className={cn(itemClass, collapsed && "relative justify-center px-0")}
    >
      <page.icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
      {!collapsed && <span className="truncate">{name}</span>}
      {badge.count === 0 ? null : collapsed ? (
        <span
          aria-hidden
          className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-primary"
        />
      ) : (
        <span
          aria-hidden
          className="ms-auto flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[0.6875rem] font-medium text-primary-foreground tabular-nums"
        >
          {badge.count}
        </span>
      )}
    </Link>
  );
  return (
    <li>
      {collapsed ? (
        <Tooltip>
          <TooltipTrigger render={link} />
          <TooltipContent role="tooltip" side="right">
            {label}
          </TooltipContent>
        </Tooltip>
      ) : (
        link
      )}
    </li>
  );
}
