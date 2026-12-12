import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { SearchIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { Input } from "@/components/ui/input";

export function ListToolbar({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 [&>search]:flex-[1_1_16rem]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function ListSearch({
  value,
  onChange,
  label,
  placeholder,
  ...inputProps
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
} & Pick<
  ComponentProps<typeof Input>,
  "id" | "aria-invalid" | "aria-describedby"
>) {
  const { t } = useLingui();
  return (
    <search className="relative block w-full min-w-0 shrink-0 sm:max-w-80">
      <SearchIcon
        aria-hidden
        className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint"
      />
      <Input
        {...inputProps}
        type="search"
        aria-label={label}
        placeholder={placeholder ?? t`Search`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="ps-8"
      />
    </search>
  );
}
