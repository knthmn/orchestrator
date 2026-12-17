import { useLingui } from "@lingui/react/macro";
import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";

import { InlineError } from "@/components/page/ListStates";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";

export function CopyField({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: ReactNode;
}) {
  const { t } = useLingui();
  const id = useId();
  const hintId = useId();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timeout = setTimeout(() => {
      setState("idle");
    }, 2000);
    return () => {
      clearTimeout(timeout);
    };
  }, [state]);
  const copy = () => {
    navigator.clipboard.writeText(value).then(
      () => {
        setState("copied");
      },
      () => {
        setState("failed");
      },
    );
  };
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          readOnly
          value={value}
          className="font-mono"
          aria-describedby={hint === undefined ? undefined : hintId}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={t`Copy ${label}`}
            onClick={copy}
          >
            {state === "copied" ? (
              <CheckIcon aria-hidden />
            ) : (
              <CopyIcon aria-hidden />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {hint === undefined ? null : (
        <FieldDescription id={hintId}>{hint}</FieldDescription>
      )}
      <span role="status" className="sr-only">
        {state === "copied" ? t`Copied.` : ""}
      </span>
      {state === "failed" ? (
        <InlineError
          message={t`Could not copy. Select the text and copy it.`}
          onRetry={copy}
        />
      ) : null}
    </Field>
  );
}
