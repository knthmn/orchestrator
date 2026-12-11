import { type ComponentProps, type ReactNode, useId } from "react";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { slugify } from "@/lib/slugify";

export function TextField({
  label,
  hint,
  error,
  className,
  inputClassName,
  ...input
}: Omit<ComponentProps<typeof Input>, "id" | "className"> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  inputClassName?: string;
}) {
  const id = useId();
  const hintId = useId();
  const errorId = useId();
  const describedBy =
    [hint === undefined ? null : hintId, error === undefined ? null : errorId]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <Field className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        {...input}
        id={id}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy}
        className={inputClassName}
      />
      {hint === undefined ? null : (
        <FieldDescription id={hintId}>{hint}</FieldDescription>
      )}
      {error === undefined ? null : (
        <FieldError id={errorId} role="status">
          {error}
        </FieldError>
      )}
    </Field>
  );
}

export function slugFromName(
  name: string,
  previousName: string,
  slug: string,
): string {
  const derived = slugify(previousName, "");
  return slug === derived ? slugify(name, "") : slug;
}
