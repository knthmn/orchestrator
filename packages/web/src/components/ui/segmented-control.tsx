import { cn } from "cn";
import type { ReactNode, Ref } from "react";

function SegmentedControl<T extends string>({
  ref,
  label,
  options,
  value,
  onChange,
  className,
  itemClassName,
}: {
  ref?: Ref<HTMLDivElement>;
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  itemClassName?: string;
}) {
  return (
    <div
      ref={ref}
      role="radiogroup"
      tabIndex={-1}
      aria-label={label}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5 text-sm",
        className,
      )}
      onKeyDown={(event) => {
        const step =
          event.key === "ArrowRight" || event.key === "ArrowDown"
            ? 1
            : event.key === "ArrowLeft" || event.key === "ArrowUp"
              ? -1
              : 0;
        if (step === 0) return;
        event.preventDefault();
        const index = options.findIndex((option) => option.value === value);
        const next = options[(index + step + options.length) % options.length];
        if (next === undefined) return;
        onChange(next.value);
        const group = event.currentTarget;
        requestAnimationFrame(() => {
          group
            .querySelector<HTMLElement>(`[data-value="${next.value}"]`)
            ?.focus();
        });
      }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          data-value={option.value}
          aria-checked={value === option.value}
          tabIndex={value === option.value ? 0 : -1}
          onClick={() => {
            onChange(option.value);
          }}
          className={cn(
            "rounded px-2.5 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
            value === option.value
              ? "bg-background font-medium text-foreground ring-1 ring-border ring-inset"
              : "text-muted-foreground hover:text-foreground",
            itemClassName,
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export { SegmentedControl };
