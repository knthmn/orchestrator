import { cn } from "cn";
import type { ReactNode } from "react";

export function Rows({ children }: { children: ReactNode }) {
  return (
    <dl className="grid gap-y-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-x-4">
      {children}
    </dl>
  );
}

export function Row({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="text-muted-foreground max-sm:-mb-2 max-sm:text-xs">
        {label}
      </dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

export function FormRow({
  label,
  htmlFor,
  labelId,
  isText = false,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  labelId?: string;
  isText?: boolean;
  children: ReactNode;
}) {
  const className = cn("text-muted-foreground", !isText && "sm:pt-2");
  return (
    <div className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
      {htmlFor === undefined ? (
        <div id={labelId} className={className}>
          {label}
        </div>
      ) : (
        <label id={labelId} htmlFor={htmlFor} className={className}>
          {label}
        </label>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function RowHint({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className="mt-1.5 text-xs text-muted-foreground">
      {children}
    </p>
  );
}

export function RowError({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return children === undefined ? null : (
    <p id={id} role="alert" className="mt-1.5 text-xs text-destructive">
      {children}
    </p>
  );
}
