import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { BotIcon } from "lucide-react";
import { type Ref, useCallback, useLayoutEffect, useRef } from "react";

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
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useSignOut } from "@/lib/useSignOut";

import {
  allPages,
  type FramePage,
  mainPages,
  settingsPage,
  useCurrentSection,
  useIsPageActive,
  useIsSubpageActive,
  usePageLabel,
} from "./navigation";
import { type FrameUser, UserMenu } from "./UserMenu";

export function AppSidebar({ user }: { user: FrameUser }) {
  const { isMobile, state } = useSidebar();
  const section = useCurrentSection();
  const signOut = useSignOut();
  const onSignOut = () => {
    void signOut();
  };
  const railRef = useRef<HTMLDivElement>(null);
  const focusCurrentRailLink = useCallback(() => {
    railRef.current?.querySelector<HTMLElement>("a[data-active]")?.focus();
  }, []);

  return (
    <Sidebar
      collapsible="icon"
      className="overflow-hidden *:data-[sidebar=sidebar]:flex-row"
    >
      {isMobile ? (
        <MobileNav user={user} onSignOut={onSignOut} />
      ) : (
        <>
          <Rail ref={railRef} user={user} onSignOut={onSignOut} />
          {section === undefined || state === "collapsed" ? null : (
            <SectionPanel
              section={section}
              onRemovedWithFocus={focusCurrentRailLink}
            />
          )}
        </>
      )}
    </Sidebar>
  );
}

function Rail({
  ref,
  user,
  onSignOut,
}: {
  ref: Ref<HTMLDivElement>;
  user: FrameUser;
  onSignOut: () => void;
}) {
  const { t } = useLingui();

  return (
    <div
      ref={ref}
      className="flex h-full w-(--sidebar-width-icon) shrink-0 flex-col items-center bg-rail py-2 text-rail-foreground"
    >
      <div className="flex size-9 items-center justify-center text-rail-accent-foreground">
        <BotIcon aria-hidden className="size-5" />
        <span className="sr-only">
          <Trans>Agent Orchestrator</Trans>
        </span>
      </div>
      <nav
        aria-label={t`Main`}
        className="mt-3 flex min-h-0 flex-1 flex-col justify-between gap-1"
      >
        <ul className="flex flex-col gap-1">
          {mainPages.map((page) => (
            <li key={page.to}>
              <RailLink page={page} />
            </li>
          ))}
        </ul>
        <ul className="flex flex-col gap-1">
          <li>
            <RailLink page={settingsPage} />
          </li>
        </ul>
      </nav>
      <div className="mt-1">
        <UserMenu variant="rail" user={user} onSignOut={onSignOut} />
      </div>
    </div>
  );
}

function RailLink({ page }: { page: FramePage }) {
  const pageLabel = usePageLabel();
  const isPageActive = useIsPageActive();
  const label = pageLabel(page);
  const isActive = isPageActive(page);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to={page.to}
            aria-label={label}
            aria-current={isActive ? "page" : undefined}
            activeOptions={{ exact: true }}
            data-active={isActive ? "" : undefined}
            className="flex size-9 items-center justify-center rounded-md outline-none hover:bg-rail-accent/50 hover:text-rail-accent-foreground focus-visible:ring-2 focus-visible:ring-rail-accent-foreground pointer-coarse:size-11 data-active:bg-rail-accent data-active:text-rail-accent-foreground"
          />
        }
      >
        <page.icon aria-hidden className="size-4.5" />
      </TooltipTrigger>
      <TooltipContent side="inline-end">{label}</TooltipContent>
    </Tooltip>
  );
}

function SectionPanel({
  section,
  onRemovedWithFocus,
}: {
  section: FramePage;
  onRemovedWithFocus: () => void;
}) {
  const { t } = useLingui();
  const isSubpageActive = useIsSubpageActive();
  const label = t(section.label);
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    return () => {
      if (panel?.contains(document.activeElement)) onRemovedWithFocus();
    };
  }, [onRemovedWithFocus]);

  return (
    <div
      ref={panelRef}
      className="flex h-full w-(--section-panel-width) shrink-0 flex-col"
    >
      <SidebarHeader className="h-12 justify-center border-b px-4">
        <span className="truncate text-sm font-semibold">{label}</span>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={label}>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {section.subpages?.map((subpage) => {
                  const isActive = isSubpageActive(subpage);
                  return (
                    <SidebarMenuItem key={subpage.to}>
                      <SidebarMenuButton
                        isActive={isActive}
                        className="pointer-coarse:h-11"
                        render={
                          <Link
                            to={subpage.to}
                            aria-current={isActive ? "page" : undefined}
                          />
                        }
                      >
                        <span>{t(subpage.label)}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
    </div>
  );
}

function MobileNav({
  user,
  onSignOut,
}: {
  user: FrameUser;
  onSignOut: () => void;
}) {
  const { t } = useLingui();
  const pageLabel = usePageLabel();
  const { setOpenMobile } = useSidebar();
  const isPageActive = useIsPageActive();
  const isSubpageActive = useIsSubpageActive();
  const close = () => {
    setOpenMobile(false);
  };

  return (
    <div className="flex h-full w-full flex-col">
      <SidebarHeader>
        <div className="flex h-8 items-center gap-2 px-2 text-sm font-semibold">
          <BotIcon aria-hidden className="size-4 shrink-0" />
          <span className="truncate">
            <Trans>Agent Orchestrator</Trans>
          </span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t`Main`}>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {allPages.map((page) => {
                  const label = pageLabel(page);
                  const isActive = isPageActive(page);
                  return (
                    <SidebarMenuItem key={page.to}>
                      <SidebarMenuButton
                        isActive={isActive}
                        className="h-11"
                        render={
                          <Link
                            to={page.to}
                            aria-current={isActive ? "page" : undefined}
                            activeOptions={{ exact: true }}
                            onClick={close}
                          />
                        }
                      >
                        <page.icon aria-hidden />
                        <span>{label}</span>
                      </SidebarMenuButton>
                      {isActive && page.subpages !== undefined ? (
                        <SidebarMenuSub>
                          {page.subpages.map((subpage) => {
                            const isSubActive = isSubpageActive(subpage);
                            return (
                              <SidebarMenuSubItem key={subpage.to}>
                                <SidebarMenuSubButton
                                  isActive={isSubActive}
                                  className="h-11"
                                  render={
                                    <Link
                                      to={subpage.to}
                                      aria-current={
                                        isSubActive ? "page" : undefined
                                      }
                                      onClick={close}
                                    />
                                  }
                                >
                                  <span>{t(subpage.label)}</span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            );
                          })}
                        </SidebarMenuSub>
                      ) : null}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu variant="sidebar" user={user} onSignOut={onSignOut} />
      </SidebarFooter>
    </div>
  );
}
