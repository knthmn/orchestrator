import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { WorkflowIcon } from "lucide-react";

import { useAttention } from "@/components/agent-attention/useAttention";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import { useSignOut } from "@/lib/useSignOut";

import {
  type FramePage,
  mainPages,
  settingsPage,
  useIsPageActive,
  useIsSubpageActive,
} from "./navigation";
import { type FrameUser, UserMenu } from "./UserMenu";

export function AppSidebar({ user }: { user: FrameUser }) {
  const { t } = useLingui();
  const signOut = useSignOut();
  const { isMobile, setOpenMobile } = useSidebar();
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="offcanvas">
      <SidebarHeader className="h-14 justify-center px-4">
        <div className="flex items-center gap-2.5 text-[0.9375rem] font-semibold tracking-tight text-foreground">
          <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <WorkflowIcon aria-hidden className="size-3.5" />
          </span>
          <Trans>Agent Orchestrator</Trans>
        </div>
      </SidebarHeader>
      <SidebarContent className="px-3">
        <nav
          aria-label={t`Main`}
          className="flex min-h-0 flex-1 flex-col justify-between gap-4 pb-3"
        >
          <ul className="flex flex-col gap-0.5">
            {mainPages.map((page) => (
              <NavItem key={page.to} page={page} onNavigate={close} />
            ))}
          </ul>
          <ul className="flex flex-col gap-0.5">
            <NavItem page={settingsPage} onNavigate={close} />
          </ul>
        </nav>
      </SidebarContent>
      <SidebarFooter className="border-t px-3 py-2">
        <UserMenu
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
  const count = page.to === "/agents" || page.to === "/inbox" ? total : 0;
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
  const isSubpageActive = useIsSubpageActive();
  const badge = useAttentionCount(page);
  const name = t(page.label);
  const isActive = isPageActive(page);
  const showSubpages = isActive && page.subpages !== undefined;

  return (
    <li>
      <Link
        to={showSubpages ? page.activeFor : page.to}
        activeOptions={{ exact: showSubpages }}
        aria-label={badge.count === 0 ? undefined : `${name}, ${badge.label}`}
        aria-current={isActive && !showSubpages ? "page" : undefined}
        onClick={onNavigate}
        className={cn(itemClass, showSubpages && "font-medium text-foreground")}
      >
        <page.icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="truncate">{name}</span>
        {badge.count === 0 ? null : (
          <span
            aria-hidden
            className="ms-auto flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[0.6875rem] font-medium text-primary-foreground tabular-nums"
          >
            {badge.count}
          </span>
        )}
      </Link>
      {showSubpages ? (
        <ul className="mt-0.5 flex flex-col gap-0.5 ps-6.5">
          {page.subpages?.map((subpage) => (
            <li key={subpage.to}>
              <Link
                to={subpage.to}
                aria-current={isSubpageActive(subpage) ? "page" : undefined}
                onClick={onNavigate}
                className={itemClass}
              >
                <span className="truncate">{t(subpage.label)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
