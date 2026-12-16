---
title: Memory
description: "Memory entries that agents share, their categories and scopes, and who can change them."
order: 6
---

# Memory

Memory is a list of entries that agents share, managed under Memory (`/memory`).

- **Entries:** free-form text with a category: `preference` (about the user), `convention` (about a project or the team), `lesson` (from a failure) or `fact`. Each entry records who wrote it and who changed it last, an agent or a user.
- **Scopes:** every entry belongs to one scope. An agent sees the entries of its scope and the scopes above it. An entry in the root reaches every agent.
- **Search:** agents search with `memory_search`, which uses PostgreSQL full-text search in English and shows each entry's scope slug. Memory is not in the system prompt.
- **Writes:** agents add, update and remove entries with `memory_add`, `memory_update` and `memory_remove`. `memory_add` writes into the agent's own scope. Within a scope, the last write wins.
- **Write limits:** an agent changes only the entries of its own scope, even when it manages that scope. A write into a scope above, through `memory_add`'s optional `scope` slug or on an entry of that scope, is refused with a message that names the scope. Only people, in the dashboard, and agents of that scope change those entries. An entry in a scope the agent cannot see is reported as not found.

## Dashboard

- You search, add, edit and delete entries of every scope. Rows show the text, scope, category, last author (person or agent) and update time. Hover over the time for its exact value.
- Search filters while you type. Filter by one or more categories or scopes; the scope filter includes all descendant scopes, but not parent scopes. Search, filters and sort are kept in the URL and restored on reload.
- Sort by update date, newest first, or by scope name. More entries load as you scroll; **Load more entries** also loads the next page.
- A new entry goes into the scope you choose, by default the filter's scope or the root.
- Open a row's **Entry actions** menu to edit or delete it. To move an entry, change its scope in **Edit memory entry**.
- After deleting, **Undo** is available for eight seconds. The server deletes the entry when that window ends; Undo preserves its creator, last author and timestamps. Navigating to another page keeps the pending deletion, but reloading or closing the browser during the window cancels it. A failed deletion restores the row and offers **Retry**.
