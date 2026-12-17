import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { InfoIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export function InfoHint({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string | undefined;
}) {
  const { t } = useLingui();
  return (
    <Popover>
      <PopoverTrigger
        aria-label={t`About ${label}`}
        className={cn(
          "relative inline-flex size-5 shrink-0 items-center justify-center rounded-full align-middle text-muted-foreground after:absolute after:-inset-1.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:after:-inset-3",
          className,
        )}
      >
        <InfoIcon aria-hidden className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3 text-xs font-normal text-pretty">
        {children}
      </PopoverContent>
    </Popover>
  );
}
