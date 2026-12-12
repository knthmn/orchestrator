import { Combobox } from "@base-ui/react/combobox";
import { Trans, useLingui } from "@lingui/react/macro";
import { useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { cn } from "cn";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import {
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { FilterTrigger, filterSummary } from "@/components/ui/filter-trigger";
import { popoverSurface } from "@/components/ui/popover";

export interface SelectOption {
  value: string;
  label: string;
  description?: string | undefined;
  group?: string | undefined;
  count?: number | undefined;
  leading?: ReactNode;
  indent?: number | undefined;
  keywords?: string | undefined;
}

type Row =
  | { kind: "group"; key: string; label: string }
  | { kind: "option"; key: string; option: SelectOption; index: number };

const ROW_HEIGHT = 32;
const ROW_HEIGHT_WITH_DESCRIPTION = 44;
const GROUP_HEIGHT = 28;

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

export function matchOptions(
  options: SelectOption[],
  query: string,
): SelectOption[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return options;
  return options.filter((option) => {
    const haystack = normalize(
      [option.label, option.description, option.group, option.keywords]
        .filter(Boolean)
        .join(" "),
    );
    return terms.every((term) => haystack.includes(term));
  });
}

function toRows(options: SelectOption[]): Row[] {
  const rows: Row[] = [];
  let group: string | undefined;
  options.forEach((option, index) => {
    if (option.group !== undefined && option.group !== group) {
      rows.push({
        kind: "group",
        key: `group:${option.group}:${String(index)}`,
        label: option.group,
      });
    }
    group = option.group;
    rows.push({ kind: "option", key: option.value, option, index });
  });
  return rows;
}

function rowHeight(row: Row | undefined): number {
  if (row === undefined) return ROW_HEIGHT;
  if (row.kind === "group") return GROUP_HEIGHT;
  return row.option.description === undefined
    ? ROW_HEIGHT
    : ROW_HEIGHT_WITH_DESCRIPTION;
}

function OptionCheck({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-sm border",
        checked
          ? "border-primary bg-primary text-primary-foreground"
          : "border-input bg-background",
      )}
    >
      {checked ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
    </span>
  );
}

function VirtualList({
  rows,
  open,
  multiple,
  selected,
  virtualizerRef,
}: {
  rows: Row[];
  open: boolean;
  multiple: boolean;
  selected: Set<string>;
  virtualizerRef: RefObject<Virtualizer<HTMLDivElement, Element> | null>;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const optionCount = rows.filter((row) => row.kind === "option").length;
  // eslint-disable-next-line react/incompatible-library -- The virtualizer re-renders this list itself; React Compiler skipping it is intended.
  const virtualizer = useVirtualizer({
    enabled: open,
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => rowHeight(rows[index]),
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 12,
    paddingStart: 4,
    paddingEnd: 4,
    scrollPaddingStart: 4,
    scrollPaddingEnd: 4,
    initialRect: { width: 280, height: 320 },
  });
  useImperativeHandle(virtualizerRef, () => virtualizer);
  const handleScrollRef = useCallback(
    (element: HTMLDivElement | null) => {
      scrollRef.current = element;
      if (element !== null) virtualizer.measure();
    },
    [virtualizer],
  );
  const totalSize = virtualizer.getTotalSize();
  if (rows.length === 0) return null;
  return (
    <div
      role="presentation"
      ref={handleScrollRef}
      className="h-[min(20rem,var(--total-size))] max-h-[calc(var(--available-height)-6rem)] overflow-auto overscroll-contain"
      style={{ "--total-size": `${String(totalSize)}px` } as CSSProperties}
    >
      <div
        role="presentation"
        className="relative w-full"
        style={{ height: totalSize }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (row === undefined) return null;
          const style: CSSProperties = {
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: virtualRow.size,
            transform: `translateY(${String(virtualRow.start)}px)`,
          };
          if (row.kind === "group") {
            return (
              <div
                key={row.key}
                role="presentation"
                aria-hidden
                style={style}
                className="flex items-end px-3 pb-1 text-xs font-medium text-muted-foreground"
              >
                {row.label}
              </div>
            );
          }
          const { option } = row;
          const checked = selected.has(option.value);
          return (
            <div key={row.key} style={style} className="px-1">
              <Combobox.Item
                value={option}
                index={row.index}
                aria-label={[
                  option.label,
                  option.description,
                  option.group,
                  option.count === undefined ? undefined : String(option.count),
                ]
                  .filter((part) => part !== undefined && part !== "")
                  .join(", ")}
                aria-setsize={optionCount}
                aria-posinset={row.index + 1}
                className="flex h-full cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50"
                style={
                  option.indent === undefined
                    ? undefined
                    : { paddingInlineStart: 8 + option.indent * 16 }
                }
              >
                {multiple ? <OptionCheck checked={checked} /> : null}
                {option.leading}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{option.label}</span>
                  {option.description === undefined ? null : (
                    <span className="block truncate text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  )}
                </span>
                {option.count === undefined ? null : (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {option.count}
                  </span>
                )}
                {multiple ? null : (
                  <span className="flex w-3.5 shrink-0 justify-center">
                    {checked ? (
                      <CheckIcon aria-hidden className="size-3.5" />
                    ) : null}
                  </span>
                )}
              </Combobox.Item>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface BaseProps {
  label: string;
  options: SelectOption[];
  searchPlaceholder?: string | undefined;
  footer?: ReactNode;
  variant?: "filter" | "field" | undefined;
  placeholder?: string | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-describedby"?: string | undefined;
}

function FieldTrigger({
  text,
  placeholder,
  ...props
}: ComponentProps<"button"> & { text: string; placeholder: string }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "flex h-9 w-full min-w-0 items-center justify-between gap-1.5 rounded-md border border-input bg-background ps-2.5 pe-2 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        props.className,
      )}
    >
      <span className={cn("truncate", text === "" && "text-muted-foreground")}>
        {text === "" ? placeholder : text}
      </span>
      <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-faint" />
    </button>
  );
}

function useSelectList(options: SelectOption[]) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const virtualizerRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(
    null,
  );
  const byValue = useMemo(
    () => new Map(options.map((option) => [option.value, option])),
    [options],
  );
  const filtered = useMemo(
    () => matchOptions(options, query),
    [options, query],
  );
  const rows = useMemo(() => toRows(filtered), [filtered]);
  const rowIndexByOption = useMemo(() => {
    const map = new Map<number, number>();
    rows.forEach((row, rowIndex) => {
      if (row.kind === "option") map.set(row.index, rowIndex);
    });
    return map;
  }, [rows]);
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const onTriggerKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.key.length !== 1 ||
      event.key === " " ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    setQuery(event.key);
    setOpen(true);
  };
  const onItemHighlighted = (
    item: SelectOption | undefined,
    { reason, index }: { reason: string; index: number },
  ) => {
    const virtualizer = virtualizerRef.current;
    if (item === undefined || virtualizer === null) return;
    const rowIndex = rowIndexByOption.get(index);
    if (rowIndex === undefined) return;
    const isEdge = index === 0 || index === filtered.length - 1;
    if (reason === "none" || (reason === "keyboard" && isEdge)) {
      queueMicrotask(() => {
        virtualizer.scrollToIndex(rowIndex, {
          align: index === filtered.length - 1 ? "start" : "end",
        });
      });
    }
  };
  return {
    open,
    query,
    setQuery,
    byValue,
    filtered,
    rows,
    virtualizerRef,
    onOpenChange,
    onTriggerKeyDown,
    onItemHighlighted,
  };
}

function Popup({
  label,
  searchPlaceholder,
  rows,
  open,
  multiple,
  selected,
  virtualizerRef,
  actions,
  footer,
}: {
  label: string;
  searchPlaceholder: string;
  rows: Row[];
  open: boolean;
  multiple: boolean;
  selected: Set<string>;
  virtualizerRef: RefObject<Virtualizer<HTMLDivElement, Element> | null>;
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Combobox.Portal>
      <Combobox.Positioner align="start" sideOffset={4} className="z-50">
        <Combobox.Popup
          aria-label={label}
          className={cn(
            popoverSurface,
            "w-[max(var(--anchor-width),18rem)] max-w-(--available-width) origin-(--transform-origin)",
          )}
        >
          <div className="flex items-center gap-2 border-b border-border px-2.5">
            <SearchIcon aria-hidden className="size-3.5 shrink-0 text-faint" />
            <Combobox.Input
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              className="h-9 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-faint md:text-sm"
            />
          </div>
          <Combobox.Empty>
            <div className="px-3 py-3 text-sm text-muted-foreground">
              <Trans>No matches</Trans>
            </div>
          </Combobox.Empty>
          <Combobox.List className="outline-none empty:hidden">
            <VirtualList
              rows={rows}
              open={open}
              multiple={multiple}
              selected={selected}
              virtualizerRef={virtualizerRef}
            />
          </Combobox.List>
          {actions}
          {footer === undefined ? null : (
            <div className="border-t border-border">{footer}</div>
          )}
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  );
}

export function SearchableSelect({
  label,
  options,
  value,
  onValueChange,
  searchPlaceholder,
  footer,
  variant = "field",
  placeholder,
  id,
  disabled,
  className,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: BaseProps & {
  value: string | null;
  onValueChange: (value: string | null) => void;
}) {
  const { t } = useLingui();
  const list = useSelectList(options);
  const current =
    value === null
      ? null
      : (list.byValue.get(value) ?? { value, label: value });
  const selected = new Set(current === null ? [] : [current.value]);
  return (
    <Combobox.Root<SelectOption>
      items={options}
      filteredItems={list.filtered}
      filter={null}
      virtualized
      value={current}
      onValueChange={(next) => {
        onValueChange(next === null ? null : next.value);
      }}
      open={list.open}
      onOpenChange={list.onOpenChange}
      inputValue={list.query}
      onInputValueChange={list.setQuery}
      onItemHighlighted={list.onItemHighlighted}
      itemToStringLabel={(option) => option.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      disabled={disabled}
    >
      {variant === "filter" ? (
        <FilterTrigger
          name={label}
          disabled={disabled}
          values={current === null ? [] : [current.label]}
          onClear={() => {
            onValueChange(null);
          }}
          className={className}
          render={(props) => (
            <Combobox.Trigger
              id={id}
              onKeyDown={list.onTriggerKeyDown}
              {...props}
            />
          )}
        />
      ) : (
        <Combobox.Trigger
          id={id}
          onKeyDown={list.onTriggerKeyDown}
          aria-label={label}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          render={
            <FieldTrigger
              className={className}
              text={current?.label ?? ""}
              placeholder={placeholder ?? t`Select…`}
            />
          }
        />
      )}
      <Popup
        label={label}
        searchPlaceholder={searchPlaceholder ?? t`Search`}
        rows={list.rows}
        open={list.open}
        multiple={false}
        selected={selected}
        virtualizerRef={list.virtualizerRef}
        footer={footer}
      />
    </Combobox.Root>
  );
}

export function MultiSelect({
  label,
  options,
  value,
  onValueChange,
  searchPlaceholder,
  footer,
  variant = "filter",
  placeholder,
  id,
  disabled,
  className,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: BaseProps & {
  value: string[];
  onValueChange: (value: string[]) => void;
}) {
  const { t } = useLingui();
  const list = useSelectList(options);
  const current = value.map(
    (item) => list.byValue.get(item) ?? { value: item, label: item },
  );
  const selected = new Set(value);
  const labels = current.map((option) => option.label);
  const selectAll = () => {
    if (list.filtered.length === 0) return;
    const next = new Set(value);
    for (const option of list.filtered) next.add(option.value);
    const known = options
      .map((option) => option.value)
      .filter((item) => next.has(item));
    const unknown = value.filter((item) => !list.byValue.has(item));
    onValueChange([...known, ...unknown]);
  };
  return (
    <Combobox.Root<SelectOption, true>
      multiple
      items={options}
      filteredItems={list.filtered}
      filter={null}
      virtualized
      value={current}
      onValueChange={(next) => {
        onValueChange(next.map((option) => option.value));
      }}
      open={list.open}
      onOpenChange={list.onOpenChange}
      inputValue={list.query}
      onInputValueChange={list.setQuery}
      onItemHighlighted={list.onItemHighlighted}
      itemToStringLabel={(option) => option.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      disabled={disabled}
    >
      {variant === "filter" ? (
        <FilterTrigger
          name={label}
          disabled={disabled}
          values={labels}
          onClear={() => {
            onValueChange([]);
          }}
          className={className}
          render={(props) => (
            <Combobox.Trigger
              id={id}
              onKeyDown={list.onTriggerKeyDown}
              {...props}
            />
          )}
        />
      ) : (
        <Combobox.Trigger
          id={id}
          onKeyDown={list.onTriggerKeyDown}
          aria-label={label}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          render={
            <FieldTrigger
              className={className}
              text={filterSummary(labels)}
              placeholder={placeholder ?? t`Select…`}
            />
          }
        />
      )}
      <Popup
        label={label}
        searchPlaceholder={searchPlaceholder ?? t`Search`}
        rows={list.rows}
        open={list.open}
        multiple
        selected={selected}
        virtualizerRef={list.virtualizerRef}
        footer={footer}
        actions={
          <div className="flex justify-between border-t border-border p-1">
            <button
              type="button"
              onClick={selectAll}
              aria-disabled={list.filtered.length === 0}
              className="rounded-sm px-2 py-1 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-50"
            >
              <Trans>Select all</Trans>
            </button>
            <button
              type="button"
              onClick={() => {
                if (value.length > 0) onValueChange([]);
              }}
              aria-disabled={value.length === 0}
              className="rounded-sm px-2 py-1 text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-50"
            >
              <Trans>Clear</Trans>
            </button>
          </div>
        }
      />
    </Combobox.Root>
  );
}
