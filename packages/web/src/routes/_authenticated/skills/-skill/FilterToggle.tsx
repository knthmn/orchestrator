import { cn } from "cn";
import { CheckIcon, CirclePlusIcon } from "lucide-react";
import type { ReactNode } from "react";

export function FilterToggle({
  pressed,
  onPressedChange,
  children,
}: {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={() => {
        onPressedChange(!pressed);
      }}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-sm whitespace-nowrap transition-[background-color,border-color] duration-100 outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
        pressed
          ? "border-border-strong bg-background text-foreground"
          : "border-dashed border-border-strong text-muted-foreground",
      )}
    >
      {pressed ? (
        <CheckIcon aria-hidden className="size-3.5" />
      ) : (
        <CirclePlusIcon aria-hidden className="size-3.5" />
      )}
      {children}
    </button>
  );
}
