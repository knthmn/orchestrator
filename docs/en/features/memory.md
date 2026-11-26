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

- You search, add, edit and delete entries of every scope. Each entry shows its scope.
- The scope filter shows the entries of one scope only, without the scopes above or below it.
- A new entry goes into the scope you choose, by default the filter's scope or the root.
- To move an entry to another scope, change its scope in **Edit entry**.
