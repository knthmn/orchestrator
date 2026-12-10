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

## Components

Use the shared components in `components/ui` instead of styling elements by hand.

- **Button:** `default` (black) for the one primary action; `outline` for secondary actions such as Cancel, Retry or the "..." menu trigger; `ghost` for actions inside a toolbar, row or text, such as a quick filter or Re-sort; `destructive` only to confirm a destructive action; `icon` sizes need an `aria-label`.
- **Badge:** states that need attention or show work in progress, with a tone: `working`, `success`, `attention`, `failed`, `neutral`.
- **Table:** lists of records. No outer border; rows are divided by lines.
- **Inputs:** `Input`, `Textarea`, `Select`, `Checkbox`, with `Field` for labels, hints and errors.
- **Overlays:** `Dialog`, `AlertDialog` for destructive confirmation, `DropdownMenu` for the "..." menu, `Tooltip`, `Sheet`.
- **Card:** only on pages not yet redesigned. New UI separates content without cards.
