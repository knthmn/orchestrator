# UI guidelines

This app's theme, fonts, tokens and components. The general UI rules are in the organization skill `ui-guidelines`; follow both. New UI follows them; existing pages adopt them in their redesign. Mockups and pull request screenshots follow them too.

## Style

- **Theme:** light only. White surfaces, near-black text, gray for secondary text. The `.dark` values are not maintained.
- **Fonts:** Onest for text. IBM Plex Mono (`font-mono`) for code, IDs, addresses, slugs and commands. Both are bundled; never load fonts from another server.
- **Numbers:** tabular digits in tables, counters and anything that updates in place. Tables set this already.
- **Borders and radius:** 1px light gray borders, 6px radius. Shadows only on menus, popovers and dialogs.
- **Mobile:** the sidebar opens from the menu button below 768px.

## Tokens

Use the tokens, never raw palette classes such as `text-gray-500` or `bg-blue-50`.

| Use                                       | Class                                         |
| ----------------------------------------- | --------------------------------------------- |
| Page title (one per page)                 | `text-title`                                  |
| Section heading                           | `text-heading`                                |
| Body                                      | `text-sm`                                     |
| Metadata, secondary lines, table headers  | `text-xs text-muted-foreground`               |
| Main text                                 | `text-foreground`                             |
| Secondary text, quiet states such as Idle | `text-muted-foreground`                       |
| Placeholder and icon-only hints           | `text-faint`                                  |
| Row hover, quiet fills                    | `bg-subtle`, `bg-muted`                       |
| Hover and active nav fill                 | `bg-accent`                                   |
| Dividers between sections and rows        | `border-t`, `divide-y` (default border color) |
| Control borders                           | `border-input`                                |
| Working                                   | `text-working`, `bg-working-soft`             |
| Done, success                             | `text-success`, `bg-success-soft`             |
| Needs attention                           | `text-attention`, `bg-attention-soft`         |
| Failed                                    | `text-failed`, `bg-failed-soft`               |
| Destructive action                        | `bg-destructive`, `text-destructive`          |
| Scope color (`AgentAvatar`, `ScopeDot`)   | `tint-<color>`, `tint-<color>-soft`           |

## Components

Use the shared components in `components/ui` instead of styling elements by hand.

- **Agent and scope marks:** `AgentAvatar` for an agent (its role icon on its scope's color) and `ScopeDot` next to a scope's name. Scope colors are the one use of color that is not state; they never replace the agent's or scope's name.
- **Button:** `default` (black) for the one primary action; `outline` for secondary actions such as Cancel, Retry or the "..." menu trigger; `ghost` for actions inside a toolbar, row or text, such as a quick filter or Re-sort; `destructive` only to confirm a destructive action; `icon` sizes need an `aria-label`. While a request runs, pass `isPending`: a text button shows the spinner before its label, an icon button shows it in place of the icon, so the button keeps its size.
- **Badge:** a record's state, with a tone: `working`, `success`, `attention`, `failed`, `neutral` for normal states such as Idle. Use `StateIndicator` rather than a Badge directly.
- **Table:** lists of records. No outer border; rows are divided by lines.
- **Inputs:** `Input`, `Textarea`, `SearchableSelect` (see Selection), `Checkbox`, with `Field` for labels, hints and errors.
- **Selection:** `SearchableSelect` for one value; `MultiSelect` for several values, with optional counts per option. Options can have a `group`, a `description` for a secondary line, and a `parent` to form a collapsible tree.
  - **Search:** on by default for data lists and lists of more than 7 options; it matches label, secondary text and group, and keeps the ancestors of matching tree options. Pass `search={false}` for short fixed lists: they render a real listbox with arrow keys and type-ahead.
  - **Clear:** pass `required` when empty is not a valid value, such as a sort, a range or a required form field; it hides the clear button and types `onValueChange` without `null`. A default option looks like any other option.
  - **Select all:** `MultiSelect` `selectAll` only where all differs from none, such as agents to wake. Filters never have it; they have Clear.
- **Pickers:** `ScopePicker` (always required) and `MultiScopePicker` over the scope tree as a collapsible tree, `AgentPicker` and `MultiAgentPicker` grouped by scope (archived agents hidden unless the page passes `onShowArchivedChange`), `TimeZonePicker` with the browser's zone first, `DateRangePicker` with presets from the page, a custom range and extra options such as "Never ran". A `DateRangeValue` preset stays relative; resolve it with `resolvePreset` when the query runs, after checking the id with `isDateRangePresetId`.
- **Filters:** every filter uses the filter style: pass `variant="filter"` to the single-value selects (multi-selects and `DateRangePicker` use it by default). An empty filter shows its name with a dashed border; a set filter shows the name and values, with a clear button unless the filter is required. Scope filters are `MultiScopePicker` and include child scopes. Filter values are controlled by the page so they can live in the URL.
- **Time:** `RelativeTime` for every date and time shown to people.
- **Avatar:** `AgentAvatar` for agents, with a stable tint per agent.
- **Overlays:** `Dialog`, `AlertDialog` for destructive confirmation, `DropdownMenu` for the "..." menu, `Popover` for custom panels, `Tooltip`, `Sheet`.
- **Card:** only on pages not yet redesigned. New UI separates content without cards.

## Page patterns

Build pages from the shared patterns in `components/page`:

- **`PageHeader`:** title, optional numeric `count`, `status` and `identifier`, the primary action in `actions`, other actions as `DropdownMenuItem`s in `menu`.
- **Breadcrumbs:** only `AppFrame` renders `RouteBreadcrumbs`; pages render no back links or paths of their own. Each route registers segments as `staticData: { crumbs }`: `staticCrumb(label, linkOptions?)` for a fixed label, or `routeCrumbs({ query, crumbs })` to name a record from a query, returning segments with a plain-string `label` (undefined while loading), a plain-noun `fallback` and optional `linkOptions`. Segments never show IDs or slugs. Category layout routes (`agents/route.tsx` and similar) declare the first segment. `useRouteCrumbs` returns the flat segment list; segments from `routeCrumbs` have `record: true`.
- **Page titles:** `AppFrame` renders `RouteTitle`, which builds the browser tab title from the segments: the last segment, then the nearest non-record segment before it, then ` | Agent Orchestrator`. Routes in the app frame declare no `head` title. Routes outside it use `withAppName`.
- **`ListToolbar` with `ListSearch`:** search and filters in one row, without labels above the fields.
- **`DataTable`, `PrimaryCell` and `TableFooter`:** sortable columns, a primary cell with the name, a secondary line and the link to the record, the range and total, page numbers and Re-sort. Mark the primary and state columns `keepOnMobile`. Give secondary columns width budgets and `visibleFrom` thresholds; these use table container width, not viewport width: default 32rem, `lg` 44rem and `xl` 60rem. Identity uses the space left over. Declare search, sort, direction and page in the route's search schema with `listSearchSchema`, extended with the page's filters, and keep the row order with `useStableOrder` so live values do not move rows, and pass the same ref to `DataTable` `focusRef` and `TableFooter` `tableRef` so focus returns to the table after Re-sort.
- **`Facts` and `Fact`:** label and value pairs in container-aware tracks. Use `Metadata` and `MetadataItem` for compact secondary facts below prose; labels remain available to screen readers.
- **`StateIndicator`:** every state as a toned badge of one shape: working, attention, failed, done, and neutral for normal states such as Idle. Machine status stays plain secondary text. `AgentStatus` combines work and machine status on separate lines.
- **`Section`:** a heading with an optional count and action. The parent owns spacing between sections; do not add section padding on top of a parent gap. Its list, empty, error and loading content draws the dividers.
- **`ResourceList` and `ResourceRow`:** full-row links with a label, a wrapping summary and a chevron. Exceptional states must stay visible.
- **`EmptyState`, `ErrorState` and `SkeletonRows`:** empty, failed and loading lists. Use `InlineError` for mutation or refresh failures, retaining cached content. Skeleton variants `compact`, `table` and `prose` match the loaded row structure.
- **`RelatedRecordsSummary`:** count and at most two linked names, with a searchable, grouped, paged disclosure for larger collections. Use `RelatedRecordsList` inside an existing bounded dialog instead of nesting dialogs.
- **`DialogBody` and `AlertDialogBody`:** scrollable bodies between fixed headers and footers. Popups stay within the viewport; legacy callers without a body can scroll the whole popup. A form wrapping the header, body and footer needs `flex min-h-0 flex-col` and a gap; prefer `FormDialog` or keep the form inside `DialogBody` with an external submit button.
- **`FormDialog`, `ConfirmDialog` and `TextField`:** forms with labels above fields and errors at the field. Forms with react-hook-form use `InputFormField` instead of `TextField`. The confirm button names the action. `slugFromName` fills a slug from the name until the user edits it.
