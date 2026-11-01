import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, type LinkProps, useMatchRoute } from "@tanstack/react-router";
import {
  BookOpenIcon,
  BotIcon,
  BrainIcon,
  CalendarClockIcon,
  InboxIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  MessageSquareIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { useSignOut } from "@/lib/useSignOut";

import { type FrameUser, UserMenu } from "./UserMenu";

interface FramePage {
  to: NonNullable<LinkProps["to"]>;
  activeFor: NonNullable<LinkProps["to"]>;
  label: MessageDescriptor;
  icon: LucideIcon;
}

const pages: FramePage[] = [
  {
    to: "/dashboard",
    activeFor: "/dashboard",
    label: msg`Dashboard`,
    icon: LayoutDashboardIcon,
  },
  {
    to: "/agents/lead",
    activeFor: "/agents/lead",
    label: msg`Lead`,
    icon: MessageSquareIcon,
  },
  {
    to: "/agents",
    activeFor: "/agents",
    label: msg`Agents`,
    icon: UsersIcon,
  },
  {
    to: "/messages",
    activeFor: "/messages",
    label: msg`Messages`,
    icon: InboxIcon,
  },
  {
    to: "/skills",
    activeFor: "/skills",
    label: msg`Skills`,
    icon: BookOpenIcon,
  },
  {
    to: "/memory",
    activeFor: "/memory",
    label: msg`Memory`,
    icon: BrainIcon,
  },
  {
    to: "/triggers",
    activeFor: "/triggers",
    label: msg`Triggers`,
    icon: CalendarClockIcon,
  },
  {
    to: "/settings/models",
    activeFor: "/settings",
    label: msg`Settings`,
    icon: SettingsIcon,
  },
];

export function AppSidebar({ user }: { user: FrameUser }) {
  const { t } = useLingui();
  const matchRoute = useMatchRoute();
  const { setOpenMobile } = useSidebar();
  const signOut = useSignOut();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-8 items-center gap-2 px-2 text-sm font-semibold">
          <BotIcon aria-hidden className="size-4 shrink-0" />
          <span className="truncate group-data-[collapsible=icon]:hidden">
            <Trans>Agent Orchestrator</Trans>
          </span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t`Main`}>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {pages.map((page) => {
                  const label = t(page.label);
                  const isActive =
                    matchRoute({ to: page.activeFor, fuzzy: true }) !== false &&
                    !(
                      page.activeFor === "/agents" &&
                      matchRoute({ to: "/agents/lead" }) !== false
                    );
                  return (
                    <SidebarMenuItem key={page.to}>
                      <SidebarMenuButton
                        isActive={isActive}
                        tooltip={label}
                        className="pointer-coarse:h-11"
                        render={
                          <Link
                            to={page.to}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => {
                              setOpenMobile(false);
                            }}
                          />
                        }
                      >
                        <page.icon aria-hidden />
                        <span>{label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu
          user={user}
          onSignOut={() => {
            void signOut();
          }}
        />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
