import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";

import {
  MultiSelect,
  SearchableSelect,
  type SelectOption,
} from "@/components/ui/searchable-select";
import type { ScopeDto } from "@/definitions/scope.defn";
import { ancestorIds, scopeTree } from "@/lib/scopeTree";

type ScopeLike = Pick<ScopeDto, "id" | "parentId" | "name">;

export function scopeOptions(
  scopes: ScopeLike[],
  excludeIds: string[] = [],
): SelectOption[] {
  const names = new Map(scopes.map((scope) => [scope.id, scope.name]));
  const excluded = new Set(excludeIds);
  return scopeTree(scopes)
    .filter(({ scope }) => !excluded.has(scope.id))
    .map(({ scope }) => {
      const ancestors = ancestorIds(scopes, scope.id).slice(1);
      const path = ancestors.toReversed().map((id) => names.get(id) ?? "");
      return {
        value: scope.id,
        label: scope.name,
        keywords: path.join(" "),
        context: path.length === 0 ? undefined : path.join(" / "),
        parent: ancestors.find((id) => !excluded.has(id)),
      };
    });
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
      footer={
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {t`Includes child scopes`}
        </p>
      }
    />
  );
}
