import { Trans, useLingui } from "@lingui/react/macro";
import { useId } from "react";

import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { SearchableSelect } from "@/components/ui/searchable-select";

export function EligibilityField({
  includeChildren,
  previous,
  onChange,
}: {
  includeChildren: boolean;
  previous?: boolean;
  onChange: (includeChildren: boolean) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const hint = useId();
  const local = t`This scope only`;
  const children = t`Include child scopes`;
  const was = previous === true ? children : local;
  return (
    <Field>
      <FieldLabel htmlFor={id}>
        <Trans>Allow grants in</Trans>
      </FieldLabel>
      <SearchableSelect
        search={false}
        required
        label={t`Allow grants in`}
        id={id}
        aria-describedby={hint}
        value={includeChildren ? "children" : "local"}
        options={[
          { value: "local", label: local },
          { value: "children", label: children },
        ]}
        onValueChange={(next) => {
          onChange(next === "children");
        }}
      />
      <FieldDescription id={hint}>
        {previous !== undefined && previous !== includeChildren ? (
          <Trans>Previously: {was}</Trans>
        ) : (
          <Trans>
            Agents and triggers still need a grant to use this secret.
          </Trans>
        )}
      </FieldDescription>
    </Field>
  );
}
