import {
  type HTMLInputTypeAttribute,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  useId,
} from "react";
import {
  Controller,
  type ControllerProps,
  type FieldPath,
  type FieldPathValue,
  type FieldValues,
} from "react-hook-form";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function InputFormField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>(
  props: FieldPathValue<TFieldValues, TName> extends string
    ? Omit<ControllerProps<TFieldValues, TName>, "render"> & {
        label: ReactNode;
        description?: ReactNode;
        placeholder?: string;
        className?: string;
        type?: HTMLInputTypeAttribute;
        autoComplete?: string;
        inputMode?: InputHTMLAttributes<HTMLInputElement>["inputMode"];
        inputRef?: Ref<HTMLInputElement>;
      }
    : never,
) {
  const inputId = useId();
  const descriptionId = useId();
  const errorId = useId();
  return (
    <Controller
      {...props}
      render={({ field, fieldState }) => (
        <Field className={props.className}>
          <FieldLabel htmlFor={inputId}>{props.label}</FieldLabel>
          <Input
            {...field}
            ref={(element: HTMLInputElement | null) => {
              field.ref(element);
              if (typeof props.inputRef === "function") {
                props.inputRef(element);
              } else if (props.inputRef) {
                props.inputRef.current = element;
              }
            }}
            id={inputId}
            type={props.type}
            autoComplete={props.autoComplete}
            inputMode={props.inputMode}
            placeholder={props.placeholder}
            aria-invalid={fieldState.invalid}
            aria-describedby={
              [
                props.description ? descriptionId : null,
                fieldState.invalid ? errorId : null,
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
          />
          {props.description && (
            <FieldDescription id={descriptionId}>
              {props.description}
            </FieldDescription>
          )}
          {fieldState.invalid && (
            <FieldError id={errorId} errors={[fieldState.error]} />
          )}
        </Field>
      )}
    />
  );
}
