import { cn } from "cn";
import type { ElementType, ReactNode } from "react";

export function BaseContainer({
  fullWidth = false,
  children,
  className,
  as,
}: {
  fullWidth?: boolean;
  children: ReactNode;
  className?: string;
  as?: "div" | "main";
}) {
  const Component = (as ?? "main") as ElementType;
  return (
    <Component
      className={cn(
        "mx-auto w-full px-4 py-6 md:px-6 lg:px-8",
        !fullWidth && "max-w-6xl",
        className,
      )}
    >
      {children}
    </Component>
  );
}
