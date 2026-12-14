import { useLingui } from "@lingui/react/macro";
import { useId } from "react";

import { Field, FieldLabel } from "@/components/ui/field";
import { OptionSelect } from "@/components/ui/option-select";

export function ReachField({
  native,
  value,
  onChange,
}: {
  native: boolean;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  return (
    <Field className="gap-1.5">
      <FieldLabel htmlFor={id}>
        {native ? t`Native tools available in` : t`Command grant applies to`}
      </FieldLabel>
      <OptionSelect
        id={id}
        value={value ? "children" : "local"}
        options={[
          { value: "local", label: t`This scope only` },
          { value: "children", label: t`Include child scopes` },
        ]}
        onValueChange={(reach) => {
          onChange(reach === "children");
        }}
      />
    </Field>
  );
}
