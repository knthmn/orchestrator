import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronsUpDownIcon, LogOutIcon } from "lucide-react";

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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export interface FrameUser {
  name: string;
  email: string;
}

export function UserMenu({
  collapsed = false,
  user,
  onSignOut,
}: {
  collapsed?: boolean;
  user: FrameUser;
  onSignOut: () => void;
}) {
  const { t } = useLingui();
  const name = user.name.trim();
  const email = user.email;
  const accountLabel =
    name === "" ? t`Account: ${email}` : t`Account: ${name}, ${email}`;

  const initial = (name === "" ? email : name).charAt(0).toUpperCase();

  return (
    <DropdownMenu>
      <Tooltip disabled={!collapsed}>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              aria-label={accountLabel}
              className="flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-start text-sm outline-none group-data-[collapsible=icon]:justify-center hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sidebar-accent md:px-1 pointer-coarse:h-11"
            />
          }
        >
          <span
            aria-hidden
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-[0.6875rem] font-medium text-primary-foreground"
          >
            {initial}
          </span>
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate">
                {name === "" ? email : name}
              </span>
              <ChevronsUpDownIcon aria-hidden className="size-4 text-faint" />
            </>
          )}
        </TooltipTrigger>
        <TooltipContent role="tooltip" side="right" className="break-words">
          {accountLabel}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="start" className="min-w-56">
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
}
