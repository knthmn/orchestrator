---
title: Skills
description: "Skills in /skills and manager access through /scopes: inheritance, saving, limits, moving skills and the prompt. Read before creating, changing or moving a skill."
order: 10
---

# Skills

A skill is a procedure for agents, stored as a folder in the [Agent Skills](https://agentskills.io) format. The folder holds a `SKILL.md` and optional other files, such as scripts. `SKILL.md` starts with front matter with `name` (equal to the folder name) and `description`, followed by the steps. The dashboard manages skills under Skills (`/skills`).

## Scopes

- **Ownership:** every skill belongs to one [scope](scopes.md). An agent sees the skills of its scope and the scopes above it.
- **The mount:** each machine mounts one `/skills` folder with the skills its agent sees. A skill's path is `/skills/<name>/`, even after the skill moves to another scope.
- **New skills:** a folder that an agent creates in `/skills` belongs to the agent's scope.
- **Same names:** a name is unique within a scope. Two scopes can each have a skill with the same name. The agent sees the one of the nearest scope, and its prompt says that it overrides the one above.
- **Inherited skills are read-only:** writing, deleting or renaming a skill of a scope above fails with "read-only file system". Creating a folder with the name of such a skill, or renaming a folder to it, fails the same way. Only the dashboard creates an override. To change an inherited skill, an agent asks the user or messages an agent of the owning scope. "Manages scope" gives no exception, because it covers the agent's scope and the scopes below.
- **Propagation:** all machines read the same host folder of each scope. A change to a skill, from an agent or the dashboard, reaches every running machine below its scope at once. The prompt is rebuilt at each model request.
- **Scope moves:** when an agent moves to another scope on the Scopes page, its `/skills` shows the new scope from the next file operation, without a restart.

## Managers

- An agent with **Manages scope** sees `/scopes/<scope-slug>/skills/<name>/` for every scope below its own. Each folder holds only that scope's own skills, not inherited ones. Use `list_scopes` to find slugs.
- Managers use their file tools to create, edit and delete those skills, with the same saving rules and limits as `/skills`. Saves record the manager as the last editor. New folders cannot shadow a skill of a scope above the target scope; only the dashboard creates overrides.
- On the next file operation, running machines see new scopes, scope moves and changes to **Manages scope**, without a restart. Non-managers see an empty `/scopes`. Access to `/skills` does not change.
- `move_skill` takes `name`, `from` and `to` (scope slugs). Both scopes must be the manager's own scope or below it. A skill owned by the target scope with the same name refuses the move. As in the dashboard, a move may create an override of an inherited skill. Only managers have the tool.

## Saving from a machine

- `/skills` is read-write for the agent's own scope. Agents use their normal file tools.
- About 500 ms after the last write in a skill folder, the server reads the whole folder and saves it in the agent's scope. A removed folder deletes the skill. The last save wins.
- Writes that are not saved yet are lost if the server crashes. On `SIGINT` or `SIGTERM` the server saves them.
- Symbolic links cannot be created in `/skills` or `/scopes`. The server never follows one when it reads a skill.

## Limits

- A folder name has lowercase letters, digits and single hyphens, at most 64 characters.
- A skill is at most 1 MiB and 1000 files and folders.
- Only folders are kept. A loose file in `/skills` is reported and removed at the next start.
- A folder that breaks these rules is not saved. Agents of its scope see the reason in their prompt, and the Skills page lists it under "Folders not saved".
- Files that are not UTF-8 text are stored as base64.
- `machines.json` mounts cannot use `/skills` or `/scopes`.
- Skills have no versions.

## Prompt

- Each desk's system prompt has a `skills` section. It lists the name, description and `SKILL.md` path of every skill the agent sees, marks inherited skills as read-only with their scope, and says how to save a new skill.
- A skill with missing or invalid front matter is still saved, and the prompt lists it with its problem.
- Managers also get instructions for `/scopes` and `move_skill`, without a list of lower scopes’ skills.
- Changes apply from the next model request.

## Dashboard

- The Skills page groups skills by scope with counts. Search matches names and descriptions; the scope filter accepts several scopes and includes child scopes. Search, scope, sort and page are kept in the URL.
- Rows link to the skill and show which scope it overrides and where it is overridden. Sort by name or most recently updated, and use the page controls for more skills.
- **Create skill** defaults to the filtered scope, or the root when no scope is selected.
- A skill's page (`/skills/<scope-slug>/<name>`) edits its text files and deletes the skill. Other files are listed read-only. A save replaces only the edited files.
- The skill page has **Save skill** and an actions menu for **Move to scope** and **Delete skill**. **Move to scope** moves the skill. The move is refused when the target scope has a skill with the same name.

## Storage

- Skills are stored in the database. At start, the server writes every skill to `$DATA_DIR/skills/<scope-id>/<name>/` and removes other folders in the scope folders.
- Files changed in `$DATA_DIR/skills` on the host, outside a machine and the dashboard, are overwritten at the next start.
- The server prepares folder changes in `$DATA_DIR/skills-staging`, outside the mount.
