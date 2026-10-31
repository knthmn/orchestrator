import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronsUpDownIcon, CircleUserIcon, LogOutIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

export interface FrameUser {
  name: string;
  email: string;
}

export function UserMenu({
  user,
  onSignOut,
}: {
  user: FrameUser;
  onSignOut: () => void;
}) {
  const { isMobile, state } = useSidebar();
  const { t } = useLingui();
  const name = user.name.trim();
  const email = user.email;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<SidebarMenuButton size="lg" />}
            aria-label={
              name === "" ? t`Account: ${email}` : t`Account: ${name}, ${email}`
            }
            className="aria-expanded:bg-sidebar-accent"
          >
            <CircleUserIcon aria-hidden />
            <span className="grid min-w-0 flex-1 text-start leading-tight">
              {name === "" ? null : (
                <span className="truncate font-medium">{name}</span>
              )}
              <span className="truncate text-xs">{user.email}</span>
            </span>
            <ChevronsUpDownIcon aria-hidden className="ms-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={isMobile || state === "expanded" ? "top" : "right"}
            align="end"
            className="min-w-56"
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="grid text-sm leading-tight break-words text-foreground">
                {name === "" ? null : (
                  <span className="font-medium">{name}</span>
                )}
                <span className="text-xs text-muted-foreground">
                  {user.email}
                </span>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onSignOut}>
              <LogOutIcon aria-hidden />
              <Trans>Sign out</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
