import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useId, type ReactNode } from "react";

export function ModelDisclosure({
  name,
  pool,
  expanded,
  onToggle,
  children,
}: {
  name: string;
  pool?: boolean;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const detailsId = useId();
  const Icon = expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-describedby={detailsId}
      aria-label={t`Details for ${name}`}
      onClick={onToggle}
      className="flex min-h-8 min-w-0 cursor-pointer items-start gap-1 rounded-sm py-0.5 text-start hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <span
        className={cn(
          "min-w-0",
          pool && "flex flex-wrap items-baseline gap-x-2 @xl:block",
        )}
      >
        <span
          title={name}
          className={cn(
            "block",
            pool ? "text-base font-semibold" : "font-medium",
            expanded ? "[overflow-wrap:anywhere]" : "truncate",
          )}
        >
          {name}
        </span>
        <span
          id={detailsId}
          className="block text-xs font-normal text-muted-foreground"
        >
          {children}
        </span>
      </span>
    </button>
  );
}
