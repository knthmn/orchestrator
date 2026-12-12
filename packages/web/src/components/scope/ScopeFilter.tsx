import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { useId } from "react";

import { Label } from "@/components/ui/label";
import { FilterSelect } from "@/components/ui/option-select";
import type { ScopeDto } from "@/definitions/scope.defn";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

import { ScopeDot } from "./ScopeDot";

export function ScopeFilter({
  scopes,
  value,
  onValueChange,
}: {
  scopes: ScopeDto[];
  value: string | undefined;
  onValueChange: (slug: string | undefined) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const known = scopes.find((scope) => scope.slug === value);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <Label htmlFor={id}>
          <Trans>Scope</Trans>
        </Label>
        <FilterSelect
          id={id}
          className="w-auto min-w-40"
          value={value}
          allLabel={t`All scopes`}
          options={[
            ...scopeTree(scopes).map((node) => ({
              value: node.scope.slug,
              label: scopeOptionLabel(node),
              leading: <ScopeDot color={node.scope.color} />,
            })),
            ...(value !== undefined && known === undefined
              ? [{ value, label: t`Unknown scope ${value}` }]
              : []),
          ]}
          onValueChange={onValueChange}
        />
      </div>
      {known === undefined ? null : (
        <Link
          to="/scopes/$scope"
          params={{ scope: known.slug }}
          className="pb-2 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          <Trans>Open the scope</Trans>
        </Link>
      )}
    </div>
  );
}
