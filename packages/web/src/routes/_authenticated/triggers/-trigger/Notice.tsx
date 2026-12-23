import { AlertTriangleIcon } from "lucide-react";
import type { ReactNode } from "react";

export function Notice({
  action,
  children,
}: {
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-y py-3 text-sm">
      <AlertTriangleIcon
        aria-hidden
        className="size-4 shrink-0 text-attention"
      />
      <p className="min-w-0 flex-1 basis-56">{children}</p>
      {action}
    </div>
  );
}

export function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-sm">
      <AlertTriangleIcon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-attention"
      />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}
