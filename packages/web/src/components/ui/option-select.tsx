import { cn } from "cn";
import type { ReactNode, Ref } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface SelectOption<T extends string> {
  value: T;
  label: string;
  leading?: ReactNode;
}

export function OptionSelect<T extends string>({
  id,
  value,
  options,
  onValueChange,
  className,
  triggerRef,
  disabled,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  "aria-label": ariaLabel,
}: {
  id?: string | undefined;
  value: T;
  options: SelectOption<T>[];
  onValueChange: (value: T) => void;
  className?: string | undefined;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  disabled?: boolean | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-describedby"?: string | undefined;
  "aria-label"?: string | undefined;
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SelectTrigger
        ref={triggerRef}
        id={id}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel}
        className={cn("w-full", className)}
      >
        <SelectValue>
          {(selected: T | null) => {
            const option = options.find((item) => item.value === selected);
            if (option === undefined) return "";
            return option.leading === undefined ? (
              option.label
            ) : (
              <span className="flex items-center gap-2">
                {option.leading}
                {option.label}
              </span>
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="w-auto max-w-(--available-width) min-w-(--anchor-width)">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            label={option.label}
          >
            {option.leading}
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const ALL = "__all__";

export function FilterSelect<T extends string>({
  value,
  allLabel,
  options,
  onValueChange,
  ...props
}: {
  id?: string | undefined;
  value: T | undefined;
  allLabel: string;
  options: SelectOption<T>[];
  onValueChange: (value: T | undefined) => void;
  className?: string | undefined;
}) {
  return (
    <OptionSelect<T | typeof ALL>
      {...props}
      value={value ?? ALL}
      options={[{ value: ALL, label: allLabel }, ...options]}
      onValueChange={(next) => {
        onValueChange(next === ALL ? undefined : next);
      }}
    />
  );
}
