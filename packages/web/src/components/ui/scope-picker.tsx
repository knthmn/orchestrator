import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";

import {
  MultiSelect,
  SearchableSelect,
  type SelectOption,
} from "@/components/ui/searchable-select";
import type { ScopeDto } from "@/definitions/scope.defn";
import { sortedScopes } from "@/lib/scopes";

type ScopeLike = Pick<ScopeDto, "id" | "name">;

export function scopeOptions(
  scopes: ScopeLike[],
  excludeIds: string[] = [],
): SelectOption[] {
  const excluded = new Set(excludeIds);
  return sortedScopes(scopes)
    .filter((scope) => !excluded.has(scope.id))
    .map((scope) => ({ value: scope.id, label: scope.name }));
}

interface ScopePickerBase {
  scopes: ScopeLike[];
  label?: string | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-describedby"?: string | undefined;
}

export function ScopePicker({
  scopes,
  value,
  onValueChange,
  label,
  excludeIds,
  ...props
}: ScopePickerBase & {
  excludeIds?: string[] | undefined;
  value: string | null;
  onValueChange: (value: string) => void;
}) {
  const { t } = useLingui();
  const options = useMemo(
    () => scopeOptions(scopes, excludeIds),
    [scopes, excludeIds],
  );
  return (
    <SearchableSelect
      {...props}
      required
      label={label ?? t`Scope`}
      options={options}
      value={value}
      onValueChange={onValueChange}
      searchPlaceholder={t`Search scopes`}
      placeholder={t`Select a scope`}
    />
  );
}

export function MultiScopePicker({
  scopes,
  value,
  onValueChange,
  label,
  ...props
}: ScopePickerBase & {
  value: string[];
  onValueChange: (value: string[]) => void;
}) {
  const { t } = useLingui();
  const options = useMemo(() => scopeOptions(scopes), [scopes]);
  return (
    <MultiSelect
      {...props}
      label={label ?? t`Scope`}
      options={options}
      value={value}
      onValueChange={onValueChange}
      searchPlaceholder={t`Search scopes`}
    />
  );
}
