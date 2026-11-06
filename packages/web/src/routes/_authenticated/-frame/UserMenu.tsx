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
} from "@/components/ui/sidebar";

export interface FrameUser {
  name: string;
  email: string;
}

export function UserMenu({
  variant,
  user,
  onSignOut,
}: {
  variant: "rail" | "sidebar";
  user: FrameUser;
  onSignOut: () => void;
}) {
  const { t } = useLingui();
  const name = user.name.trim();
  const email = user.email;
  const accountLabel =
    name === "" ? t`Account: ${email}` : t`Account: ${name}, ${email}`;

  const menu = (
    <DropdownMenu>
      {variant === "rail" ? (
        <DropdownMenuTrigger
          aria-label={accountLabel}
          className="flex size-9 items-center justify-center rounded-md outline-none hover:bg-rail-accent/50 hover:text-rail-accent-foreground focus-visible:ring-2 focus-visible:ring-rail-accent-foreground aria-expanded:bg-rail-accent aria-expanded:text-rail-accent-foreground pointer-coarse:size-11"
        >
          <CircleUserIcon aria-hidden className="size-4.5" />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          render={<SidebarMenuButton size="lg" />}
          aria-label={accountLabel}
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
      )}
      <DropdownMenuContent
        side={variant === "rail" ? "inline-end" : "top"}
        align="end"
        className="min-w-56"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="grid text-sm leading-tight break-words text-foreground">
            {name === "" ? null : <span className="font-medium">{name}</span>}
            <span className="text-xs text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onSignOut}>
          <LogOutIcon aria-hidden />
          <Trans>Sign out</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (variant === "rail") return menu;

  return (
    <SidebarMenu>
      <SidebarMenuItem>{menu}</SidebarMenuItem>
    </SidebarMenu>
  );
}
