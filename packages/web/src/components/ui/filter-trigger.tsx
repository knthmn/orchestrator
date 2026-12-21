import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ChevronDownIcon, XIcon } from "lucide-react";
import {
  useRef,
  type ComponentProps,
  type ReactNode,
  type ReactElement,
} from "react";

export function filterSummary(values: string[]): string {
  const [first, second] = values;
  if (first === undefined) return "";
  if (second === undefined) return first;
  if (values.length === 2) return `${first}, ${second}`;
  return `${first} +${String(values.length - 1)}`;
}

export function FilterTrigger({
  name,
  values,
  summary,
  onClear,
  render,
  className,
  disabled = false,
  clearable = true,
}: {
  clearable?: boolean | undefined;
  name: string;
  values: string[];
  summary?: ReactNode;
  onClear: () => void;
  render: (props: ComponentProps<"button">) => ReactElement;
  className?: string | undefined;
  disabled?: boolean | undefined;
}) {
  const { t } = useLingui();
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const set = values.length > 0;
  const showClear = set && clearable;

  const button = render({
    disabled,
    title: set ? values.join(", ") : undefined,
    "aria-label": set ? `${name}: ${values.join(", ")}` : name,
    className: cn(
      "inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-md border px-2.5 text-sm whitespace-nowrap transition-[background-color,border-color] duration-100 outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 data-popup-open:bg-accent",
      set
        ? cn(
            "border-border-strong bg-background",
            showClear && "rounded-e-none",
          )
        : "border-dashed border-border-strong text-muted-foreground",
    ),
    children: (
      <>
        <span className={cn("shrink-0", set && "text-muted-foreground")}>
          {set ? `${name}:` : name}
        </span>
        {set ? (
          <span className="truncate font-medium text-foreground">
            {summary ?? filterSummary(values)}
          </span>
        ) : null}
        {showClear ? null : (
          <ChevronDownIcon aria-hidden className="size-3.5 text-faint" />
        )}
      </>
    ),
  });
  return (
    <span
      ref={wrapperRef}
      data-slot="filter-trigger"
      className={cn("inline-flex max-w-full min-w-0 items-center", className)}
    >
      {button}
      {showClear ? (
        <button
          type="button"
          disabled={disabled}
          aria-label={t`Clear ${name}`}
          onClick={() => {
            if (disabled) return;
            onClear();
            wrapperRef.current?.querySelector("button")?.focus();
          }}
          className="border-border-strong inline-flex h-8 w-7 shrink-0 items-center justify-center rounded-e-md border border-s-0 text-muted-foreground transition-[background-color] duration-100 outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
        >
          <XIcon aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </span>
  );
}
