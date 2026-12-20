import { Combobox } from "@base-ui/react/combobox";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Virtualizer,
} from "@tanstack/react-virtual";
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
  type Ref,
  type RefObject,
} from "react";

import { FilterTrigger, filterSummary } from "@/components/ui/filter-trigger";
import { popoverSurface } from "@/components/ui/popover";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  selectedLabel?: string | undefined;
  renderSelected?: (wrap: boolean) => ReactNode;
  description?: string | undefined;
  group?: string | undefined;
  count?: number | undefined;
  leading?: ReactNode;
  keywords?: string | undefined;
  context?: string | undefined;
}

type Row<T extends string = string> =
  | { kind: "group"; key: string; label: string; height: number }
  | {
      kind: "option";
      key: string;
      option: SelectOption<T>;
      index: number;
      heading: number | undefined;
    };

const ROW_HEIGHT = 32;
const ROW_HEIGHT_WITH_DESCRIPTION = 44;
const GROUP_HEIGHT = 28;

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

export function matchOptions<T extends string>(
  options: SelectOption<T>[],
  query: string,
): SelectOption<T>[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return options;
  return options.filter((option) => {
    const haystack = normalize(
      [
        option.label,
        option.group === undefined ? option.selectedLabel : undefined,
        option.description,
        option.group,
        option.keywords,
      ]
        .filter(Boolean)
        .join(" "),
    );
    return terms.every((term) => haystack.includes(term));
  });
}

function toRows<T extends string>(options: SelectOption<T>[]): Row<T>[] {
  const rows: Row<T>[] = [];
  let heading: number | undefined;
  options.forEach((option, index) => {
    if (option.group === undefined) heading = undefined;
    else if (option.group !== options[index - 1]?.group) {
      heading = rows.length;
      rows.push({
        kind: "group",
        key: `group:${option.group}:${String(index)}`,
        label: option.group,
        height: GROUP_HEIGHT,
      });
    }
    const row: Row<T> = {
      kind: "option",
      key: option.value,
      option,
      index,
      heading,
    };
    const group = heading === undefined ? undefined : rows[heading];
    if (group?.kind === "group") group.height += rowHeight(row);
    rows.push(row);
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

function OptionContent({
  option,
  multiple,
  checked,
}: {
  option: SelectOption;
  multiple: boolean;
  checked: boolean;
}) {
  return (
    <>
      {multiple ? <OptionCheck checked={checked} /> : null}
      {option.leading}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate",
            option.group !== undefined &&
              option.selectedLabel !== undefined &&
              "font-semibold",
          )}
        >
          {option.group === undefined
            ? (option.renderSelected?.(false) ??
              option.selectedLabel ??
              option.label)
            : option.label}
        </span>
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
          {checked ? <CheckIcon aria-hidden className="size-3.5" /> : null}
        </span>
      )}
    </>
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
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      const row = rows[range.startIndex];
      if (
        row?.kind === "option" &&
        row.heading !== undefined &&
        !indices.includes(row.heading)
      ) {
        indices.unshift(row.heading);
      }
      return indices;
    },
    overscan: 12,
    paddingStart: 4,
    paddingEnd: 4,
    scrollPaddingStart: rows.length === optionCount ? 4 : GROUP_HEIGHT + 4,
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
            top: virtualRow.start,
            left: 0,
            width: "100%",
            height: virtualRow.size,
          };
          if (row.kind === "group") {
            return (
              <div
                key={row.key}
                role="presentation"
                aria-hidden
                style={{ ...style, height: row.height }}
                className="pointer-events-none z-10"
              >
                <div
                  title={row.label}
                  style={{ height: GROUP_HEIGHT }}
                  className="pointer-events-auto sticky top-0 flex items-end bg-background px-3 pb-1 text-xs font-medium text-muted-foreground"
                >
                  <span className="truncate">{row.label}</span>
                </div>
              </div>
            );
          }
          const { option } = row;
          return (
            <div key={row.key} style={style} className="px-1">
              <Combobox.Item
                value={option}
                index={row.index}
                title={option.selectedLabel}
                aria-label={optionName(option)}
                aria-setsize={optionCount}
                aria-posinset={row.index + 1}
                className="flex h-full cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50"
              >
                <OptionContent
                  option={option}
                  multiple={multiple}
                  checked={selected.has(option.value)}
                />
              </Combobox.Item>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function useSelectList<T extends string>(options: SelectOption<T>[]) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const virtualizerRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(
    null,
  );
  const byValue = useMemo(
    () =>
      new Map<string, SelectOption<T>>(
        options.map((option) => [option.value, option]),
      ),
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
    item: SelectOption<T> | undefined,
    { reason, index }: { reason: string; index: number },
  ) => {
    const virtualizer = virtualizerRef.current;
    if (item === undefined || virtualizer === null) return;
    const rowIndex = rowIndexByOption.get(index);
    if (rowIndex === undefined) return;
    if (reason === "keyboard" && item.group !== undefined) {
      queueMicrotask(() => {
        virtualizer.scrollToIndex(rowIndex, { align: "auto" });
      });
      return;
    }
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

interface PopupList {
  rows: Row[];
  open: boolean;
  virtualizerRef: RefObject<Virtualizer<HTMLDivElement, Element> | null>;
}

interface BaseProps<T extends string> {
  label: string;
  options: SelectOption<T>[];
  unknownLabel?: string | undefined;
  search?: boolean | undefined;
  searchPlaceholder?: string | undefined;
  footer?: ReactNode;
  variant?: "filter" | "field" | undefined;
  placeholder?: string | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-describedby"?: string | undefined;
}

type SingleValueProps<T extends string> =
  | {
      required?: false | undefined;
      value: T | null;
      onValueChange: (value: T | null) => void;
    }
  | {
      required: true;
      value: T | null;
      onValueChange: (value: T) => void;
    };

function FieldTrigger({
  text,
  placeholder,
  leading,
  ...props
}: ComponentProps<"button"> & {
  text: ReactNode;
  placeholder: string;
  leading?: ReactNode;
}) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "flex h-9 w-full min-w-0 items-center justify-between gap-1.5 rounded-md border border-input bg-background ps-2.5 pe-2 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        typeof text !== "string" && "h-auto min-h-9 py-1.5 text-start",
        props.className,
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        {text === "" ? null : leading}
        <span
          className={cn(
            typeof text === "string" ? "truncate" : "min-w-0 whitespace-normal",
            text === "" && "text-muted-foreground",
          )}
        >
          {text === "" ? placeholder : text}
        </span>
      </span>
      <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-faint" />
    </button>
  );
}

function optionName(option: SelectOption): string {
  return [
    option.selectedLabel ?? option.label,
    option.description,
    option.context,
    option.selectedLabel === undefined ? option.group : undefined,
    option.count === undefined ? undefined : String(option.count),
  ]
    .filter((part) => part !== undefined && part !== "")
    .join(", ");
}

function ClearAction({
  value,
  onClear,
  selectAll,
}: {
  value: string[];
  onClear: () => void;
  selectAll?: (() => void) | undefined;
}) {
  return (
    <div className="flex justify-between border-t border-border p-1">
      {selectAll === undefined ? (
        <span />
      ) : (
        <button
          type="button"
          onClick={selectAll}
          className="rounded-sm px-2 py-1 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Trans>Select all</Trans>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          if (value.length > 0) onClear();
        }}
        aria-disabled={value.length === 0}
        className="rounded-sm px-2 py-1 text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-50"
      >
        <Trans>Clear</Trans>
      </button>
    </div>
  );
}

function FixedList<T extends string>({
  label,
  open,
  options,
  multiple,
  selected,
  actions,
  footer,
}: {
  label: string;
  open: boolean;
  options: SelectOption<T>[];
  multiple: boolean;
  selected: Set<string>;
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <BaseSelect.Portal>
      <BaseSelect.Positioner
        align="start"
        sideOffset={4}
        alignItemWithTrigger={false}
        className="z-50"
      >
        <BaseSelect.Popup
          className={cn(
            popoverSurface,
            "w-[max(var(--anchor-width),12rem)] max-w-(--available-width) origin-(--transform-origin)",
          )}
        >
          <BaseSelect.List
            aria-label={open ? label : undefined}
            className="max-h-[min(20rem,calc(var(--available-height)-4rem))] overflow-y-auto p-1 outline-none"
          >
            {toRows(options).map((row) =>
              row.kind === "group" ? (
                <div
                  key={row.key}
                  aria-hidden
                  className="flex h-7 items-end px-2 pb-1 text-xs font-medium text-muted-foreground"
                >
                  {row.label}
                </div>
              ) : (
                <BaseSelect.Item
                  key={row.key}
                  value={row.option.value}
                  label={row.option.label}
                  title={row.option.selectedLabel}
                  aria-label={
                    optionName(row.option) === row.option.label
                      ? undefined
                      : optionName(row.option)
                  }
                  className={cn(
                    "flex cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none select-none data-disabled:opacity-50 data-highlighted:bg-accent",
                    row.option.description === undefined ? "h-8" : "h-11",
                  )}
                >
                  <OptionContent
                    option={row.option}
                    multiple={multiple}
                    checked={selected.has(row.option.value)}
                  />
                </BaseSelect.Item>
              ),
            )}
          </BaseSelect.List>
          {actions}
          {footer === undefined ? null : (
            <div className="border-t border-border">{footer}</div>
          )}
        </BaseSelect.Popup>
      </BaseSelect.Positioner>
    </BaseSelect.Portal>
  );
}

function Popup({
  label,
  searchPlaceholder,
  list,
  multiple,
  selected,
  actions,
  footer,
}: {
  label: string;
  searchPlaceholder: string;
  list: PopupList;
  multiple: boolean;
  selected: Set<string>;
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
              rows={list.rows}
              open={list.open}
              multiple={multiple}
              selected={selected}
              virtualizerRef={list.virtualizerRef}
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

export function SearchableSelect<T extends string = string>(
  props: BaseProps<T> & SingleValueProps<T>,
) {
  const {
    search = true,
    required = false,
    label,
    options,
    value,
    searchPlaceholder,
    footer,
    variant = "field",
    placeholder,
    id,
    disabled,
    className,
    triggerRef,
    "aria-invalid": ariaInvalid,
    "aria-describedby": ariaDescribedBy,
  } = props;
  const { t } = useLingui();
  const list = useSelectList(options);
  const current =
    value === null
      ? null
      : (list.byValue.get(value) ?? {
          value,
          label: props.unknownLabel ?? value,
        });
  const selectedLabel = current?.selectedLabel ?? current?.label;
  const selected = new Set(current === null ? [] : [current.value]);
  const change = (next: T | null) => {
    if (next === null) {
      if (!props.required) props.onValueChange(null);
      return;
    }
    props.onValueChange(next);
  };
  const triggerProps = {
    id,
    ref: triggerRef,
    "aria-invalid": ariaInvalid,
    "aria-describedby": ariaDescribedBy,
  };
  const trigger = (
    Trigger: typeof Combobox.Trigger | typeof BaseSelect.Trigger,
    onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void,
  ) =>
    variant === "filter" ? (
      <FilterTrigger
        name={label}
        clearable={!required}
        disabled={disabled}
        values={selectedLabel === undefined ? [] : [selectedLabel]}
        summary={current?.renderSelected?.(false)}
        onClear={() => {
          change(null);
        }}
        className={className}
        render={(filterProps) => (
          <Trigger {...triggerProps} onKeyDown={onKeyDown} {...filterProps} />
        )}
      />
    ) : (
      <Trigger
        {...triggerProps}
        onKeyDown={onKeyDown}
        aria-label={label}
        render={
          <FieldTrigger
            className={className}
            title={selectedLabel}
            text={current?.renderSelected?.(true) ?? selectedLabel ?? ""}
            leading={current?.leading}
            placeholder={placeholder ?? t`Select…`}
          />
        }
      />
    );
  if (!search) {
    return (
      <BaseSelect.Root<T>
        value={current === null ? null : current.value}
        onValueChange={(next) => {
          change(next);
        }}
        open={list.open}
        onOpenChange={list.onOpenChange}
        disabled={disabled}
      >
        {trigger(BaseSelect.Trigger)}
        <FixedList
          label={label}
          open={list.open}
          options={options}
          multiple={false}
          selected={selected}
          footer={footer}
        />
      </BaseSelect.Root>
    );
  }
  return (
    <Combobox.Root<SelectOption<T>>
      items={options}
      filteredItems={list.filtered}
      filter={null}
      virtualized
      value={current}
      onValueChange={(next) => {
        change(next === null ? null : next.value);
      }}
      open={list.open}
      onOpenChange={list.onOpenChange}
      inputValue={list.query}
      onInputValueChange={list.setQuery}
      onItemHighlighted={list.onItemHighlighted}
      itemToStringLabel={(option) => option.selectedLabel ?? option.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      disabled={disabled}
    >
      {trigger(Combobox.Trigger, list.onTriggerKeyDown)}
      <Popup
        label={label}
        searchPlaceholder={searchPlaceholder ?? t`Search`}
        list={list}
        multiple={false}
        selected={selected}
        footer={footer}
      />
    </Combobox.Root>
  );
}

export function MultiSelect<T extends string = string>({
  selectAll: showSelectAll = false,
  unknownLabel,
  search = true,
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
  triggerRef,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: BaseProps<T> & {
  selectAll?: boolean | undefined;
  value: T[];
  onValueChange: (value: T[]) => void;
}) {
  const { t } = useLingui();
  const list = useSelectList(options);
  const current = value.map(
    (item) =>
      list.byValue.get(item) ?? { value: item, label: unknownLabel ?? item },
  );
  const selected = new Set<string>(value);
  const labels = current.map((option) => option.selectedLabel ?? option.label);
  const [first, second] = current;
  const summary =
    first?.renderSelected || second?.renderSelected ? (
      <span
        className={
          variant === "field"
            ? "[overflow-wrap:anywhere] whitespace-normal"
            : "flex min-w-0 items-baseline"
        }
      >
        {first?.renderSelected?.(variant === "field") ?? labels[0]}
        {current.length > 2 ? (
          <span className="ms-1 shrink-0">+{current.length - 1}</span>
        ) : second ? (
          <>
            <span className="me-1 shrink-0">, </span>
            {second.renderSelected?.(variant === "field") ?? labels[1]}
          </>
        ) : null}
      </span>
    ) : (
      filterSummary(labels)
    );
  const selectAll = () => {
    if (list.filtered.length === 0) return;
    const next = new Set<string>(value);
    for (const option of list.filtered) next.add(option.value);
    const known = options
      .map((option) => option.value)
      .filter((item) => next.has(item));
    const unknown = value.filter((item) => !list.byValue.has(item));
    onValueChange([...known, ...unknown]);
  };
  const actions = (
    <ClearAction
      value={value}
      onClear={() => {
        onValueChange([]);
      }}
      selectAll={showSelectAll ? selectAll : undefined}
    />
  );
  const triggerProps = {
    id,
    ref: triggerRef,
    "aria-invalid": ariaInvalid,
    "aria-describedby": ariaDescribedBy,
  };
  const trigger = (
    Trigger: typeof Combobox.Trigger | typeof BaseSelect.Trigger,
    onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void,
  ) =>
    variant === "filter" ? (
      <FilterTrigger
        name={label}
        disabled={disabled}
        values={labels}
        summary={summary}
        onClear={() => {
          onValueChange([]);
        }}
        className={className}
        render={(filterProps) => (
          <Trigger {...triggerProps} onKeyDown={onKeyDown} {...filterProps} />
        )}
      />
    ) : (
      <Trigger
        {...triggerProps}
        onKeyDown={onKeyDown}
        aria-label={label}
        render={
          <FieldTrigger
            className={className}
            title={labels.join(", ") || undefined}
            text={summary}
            placeholder={placeholder ?? t`Select…`}
          />
        }
      />
    );
  if (!search) {
    return (
      <BaseSelect.Root<T, true>
        multiple
        value={value}
        onValueChange={(next) => {
          const known = options
            .map((option) => option.value)
            .filter((item) => next.includes(item));
          const unknown = value.filter((item) => !list.byValue.has(item));
          onValueChange([...unknown, ...known]);
        }}
        open={list.open}
        onOpenChange={list.onOpenChange}
        disabled={disabled}
      >
        {trigger(BaseSelect.Trigger)}
        <FixedList
          label={label}
          open={list.open}
          options={options}
          multiple
          selected={selected}
          actions={actions}
          footer={footer}
        />
      </BaseSelect.Root>
    );
  }
  return (
    <Combobox.Root<SelectOption<T>, true>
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
      itemToStringLabel={(option) => option.selectedLabel ?? option.label}
      isItemEqualToValue={(a, b) => a.value === b.value}
      disabled={disabled}
    >
      {trigger(Combobox.Trigger, list.onTriggerKeyDown)}
      <Popup
        label={label}
        searchPlaceholder={searchPlaceholder ?? t`Search`}
        list={list}
        multiple
        selected={selected}
        footer={footer}
        actions={actions}
      />
    </Combobox.Root>
  );
}
