import { Trans, useLingui } from "@lingui/react/macro";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { EmptyState } from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type {
  ConfigFieldDto,
  ConfigInput,
} from "@/definitions/integration.defn";

export type ConfigField = Omit<ConfigFieldDto, "rows" | "fixedUrl">;

export type ConfigRow = {
  key: string;
  cells: Record<string, string>;
  edited: string[];
  stored?: { values: Record<string, string>; labels: Record<string, string> };
};

export type ConfigState = Record<string, ConfigRow[]>;

export type ShownConfigProblem = {
  message: string;
  field?: string | undefined;
  rowKey?: string | undefined;
  column?: string | undefined;
};

let nextKey = 0;
function newKey(): string {
  nextKey += 1;
  return `row-${String(nextKey)}`;
}

export function initialConfig(fields: ConfigFieldDto[]): ConfigState {
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.rows.map((row) => ({
        key: newKey(),
        cells: Object.fromEntries(
          field.columns.map((column) => [
            column.name,
            row.labels[column.name] ?? row.values[column.name] ?? "",
          ]),
        ),
        edited: [],
        stored: row,
      })),
    ]),
  );
}

function submitted(row: ConfigRow): boolean {
  return Object.values(row.cells).some((cell) => cell.trim() !== "");
}

export function configInput(
  fields: ConfigField[],
  state: ConfigState,
): ConfigInput {
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      (state[field.name] ?? []).filter(submitted).map((row) => {
        const stored = row.stored;
        let untouched = stored !== undefined;
        return Object.fromEntries(
          field.columns.map((column) => {
            const cell = row.cells[column.name] ?? "";
            untouched = untouched && !row.edited.includes(column.name);
            return [
              column.name,
              untouched ? (stored?.values[column.name] ?? cell) : cell,
            ];
          }),
        );
      }),
    ]),
  );
}

export function submittedRowKey(
  state: ConfigState,
  field: string,
  index: number,
): string | undefined {
  return (state[field] ?? []).filter(submitted)[index]?.key;
}

export function sameConfig(
  fields: ConfigField[],
  a: ConfigState,
  b: ConfigState,
): boolean {
  return (
    JSON.stringify(configInput(fields, a)) ===
    JSON.stringify(configInput(fields, b))
  );
}

export function ConfigFields({
  fields,
  value,
  problem,
  onChange,
}: {
  fields: ConfigField[];
  value: ConfigState;
  problem: ShownConfigProblem | undefined;
  onChange: (value: ConfigState) => void;
}) {
  return (
    <>
      {fields.map((field) => (
        <ConfigFieldRows
          key={field.name}
          field={field}
          rows={value[field.name] ?? []}
          problem={problem?.field === field.name ? problem : undefined}
          onChange={(rows) => {
            onChange({ ...value, [field.name]: rows });
          }}
        />
      ))}
    </>
  );
}

function ConfigFieldRows({
  field,
  rows,
  problem,
  onChange,
}: {
  field: ConfigField;
  rows: ConfigRow[];
  problem: ShownConfigProblem | undefined;
  onChange: (rows: ConfigRow[]) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<
    { type: "input"; key: string } | { type: "remove"; index: number } | null
  >(null);
  useEffect(() => {
    const focus = pendingFocus.current;
    if (focus === null) return;
    pendingFocus.current = null;
    if (focus.type === "input") {
      listRef.current
        ?.querySelector<HTMLInputElement>(`[data-row="${focus.key}"] input`)
        ?.focus();
    } else {
      const buttons =
        listRef.current?.querySelectorAll<HTMLButtonElement>(
          "[data-remove-row]",
        ) ?? [];
      (
        buttons[Math.min(focus.index, buttons.length - 1)] ?? addRef.current
      )?.focus();
    }
  }, [rows]);
  const invalidRow = problem?.rowKey;
  const fieldErrorRef = useRef<HTMLParagraphElement>(null);
  const invalidColumn = problem?.column ?? field.columns[0]?.name;
  useEffect(() => {
    if (problem === undefined) return;
    if (invalidRow === undefined) {
      fieldErrorRef.current?.focus();
      return;
    }
    listRef.current
      ?.querySelector<HTMLInputElement>('[aria-invalid="true"]')
      ?.focus();
  }, [problem, invalidRow]);
  const label = field.label;
  const hint = `${id}-hint`;
  return (
    <FieldSet aria-describedby={hint}>
      <FieldLegend variant="label">{label}</FieldLegend>
      <FieldDescription id={hint}>{field.description}</FieldDescription>
      <ul className="space-y-1 text-sm text-muted-foreground">
        {field.columns.map((column) => (
          <li key={column.name} id={`${id}-${column.name}-hint`}>
            {column.label}: {column.description}
          </li>
        ))}
      </ul>
      {problem !== undefined && invalidRow === undefined ? (
        <p
          ref={fieldErrorRef}
          tabIndex={-1}
          className="text-sm font-normal text-destructive"
        >
          {problem.message}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title={<Trans>No entries yet.</Trans>} />
      ) : (
        <ul ref={listRef} className="space-y-3">
          {rows.map((row, index) => {
            const number = String(index + 1);
            const rowInvalid = invalidRow === row.key;
            const errorId = `${id}-${row.key}-error`;
            return (
              <li key={row.key} data-row={row.key} className="space-y-1">
                <div className="flex flex-wrap items-end gap-2">
                  {field.columns.map((column) => {
                    const inputId = `${id}-${row.key}-${column.name}`;
                    const invalid = rowInvalid && column.name === invalidColumn;
                    const columnLabel = column.label;
                    return (
                      <Field
                        key={column.name}
                        className="min-w-40 flex-1"
                        data-invalid={invalid}
                      >
                        <FieldLabel htmlFor={inputId}>
                          {columnLabel}
                          <span className="sr-only">
                            <Trans>, entry {number}</Trans>
                          </span>
                        </FieldLabel>
                        <Input
                          spellCheck={false}
                          id={inputId}
                          value={row.cells[column.name] ?? ""}
                          aria-invalid={invalid}
                          aria-describedby={
                            invalid
                              ? `${id}-${column.name}-hint ${errorId}`
                              : `${id}-${column.name}-hint`
                          }
                          onChange={(event) => {
                            onChange(
                              rows.map((item) =>
                                item.key === row.key
                                  ? {
                                      ...item,
                                      cells: {
                                        ...item.cells,
                                        [column.name]: event.target.value,
                                      },
                                      edited: item.edited.includes(column.name)
                                        ? item.edited
                                        : [...item.edited, column.name],
                                    }
                                  : item,
                              ),
                            );
                          }}
                        />
                      </Field>
                    );
                  })}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="pointer-coarse:size-11"
                    data-remove-row
                    aria-label={t`Remove entry ${number}`}
                    onClick={() => {
                      onChange(rows.filter((item) => item.key !== row.key));
                      pendingFocus.current = { type: "remove", index };
                    }}
                  >
                    <Trash2Icon aria-hidden />
                  </Button>
                </div>
                {rowInvalid ? (
                  <FieldError id={errorId}>{problem?.message}</FieldError>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <Button
          ref={addRef}
          type="button"
          variant="ghost"
          size="sm"
          disabled={rows.length >= field.maxRows}
          onClick={() => {
            const key = newKey();
            onChange([
              ...rows,
              {
                key,
                cells: Object.fromEntries(
                  field.columns.map((column) => [column.name, ""]),
                ),
                edited: [],
              },
            ]);
            pendingFocus.current = { type: "input", key };
          }}
        >
          <PlusIcon aria-hidden />
          <Trans>Add to {label}</Trans>
        </Button>
      </div>
    </FieldSet>
  );
}
