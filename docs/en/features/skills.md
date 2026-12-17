---
title: Skills
description: "Skills in /skills: scopes, saving, limits, moving skills and the prompt. Read before creating, changing or moving a skill."
order: 10
---

# Skills

A skill is a procedure for agents, stored as a folder in the [Agent Skills](https://agentskills.io) format. The folder holds a `SKILL.md` and optional other files, such as scripts. `SKILL.md` starts with front matter with `name` (equal to the folder name) and `description`, followed by the steps. The dashboard manages skills under Skills (`/skills`).

## Scopes

- **Ownership:** every skill belongs to one [scope](scopes.md). An agent sees the skills of its own scope only.
- **The mount:** each machine mounts one `/skills` folder with the skills of its agent's scope. A skill's path is `/skills/<name>/`.
- **New skills:** a folder that an agent creates in `/skills` belongs to the agent's scope.
- **Names:** a name is unique within a scope. Two scopes can each have a skill with the same name; each agent sees the one of its own scope.
- **Propagation:** all machines read the same host folder of each scope. A change to a skill, from an agent or the dashboard, reaches every running machine of its scope at once. The prompt is rebuilt at each model request.
- **Scope moves:** when an agent moves to another scope on the Scopes page, its `/skills` shows the new scope from the next file operation, without a restart. Moving a skill to another scope is done on the Skills page.

## Saving from a machine

- `/skills` is read-write for the agent's own scope. Agents use their normal file tools.
- About 500 ms after the last write in a skill folder, the server reads the whole folder and saves it in the agent's scope. A removed folder deletes the skill. The last save wins.
- Writes that are not saved yet are lost if the server crashes. On `SIGINT` or `SIGTERM` the server saves them.
- Symbolic links cannot be created in `/skills`. The server never follows one when it reads a skill.

## Limits

- A folder name has lowercase letters, digits and single hyphens, at most 64 characters.
- A skill is at most 1 MiB and 1000 files and folders.
- Only folders are kept. A loose file in `/skills` is reported and removed at the next start.
- A folder that breaks these rules is not saved. Agents of its scope see the reason in their prompt, and the Skills page lists it under "Folders not saved".
- Files that are not UTF-8 text are stored as base64.
- `machines.json` mounts cannot use `/skills`.
- Skills have no versions.

## Prompt

- Each desk's system prompt has a `skills` section. It lists the name, description and `SKILL.md` path of every skill of the agent's scope, and says how to save a new skill.
- A skill with missing or invalid front matter is still saved, and the prompt lists it with its problem.
- Changes apply from the next model request.

## Dashboard

- The Skills page groups skills by scope with counts. Search matches names and descriptions; the scope filter accepts several scopes. Search, scope, sort and page are kept in the URL.
- Rows link to the skill. Sort by name or most recently updated, and use the page controls for more skills.
- **Create skill** defaults to the filtered scope, or the first scope by name when none is selected.
- A skill's page (`/skills/<scope-slug>/<name>`) edits its text files and deletes the skill. Other files are listed read-only. A save replaces only the edited files.
- The skill page has **Save skill** and an actions menu for **Move to scope** and **Delete skill**. **Move to scope** moves the skill. The move is refused when the target scope has a skill with the same name.

## Storage

- Skills are stored in the database. At start, the server writes every skill to `$DATA_DIR/skills/<scope-id>/<name>/` and removes other folders in the scope folders.
- Files changed in `$DATA_DIR/skills` on the host, outside a machine and the dashboard, are overwritten at the next start.
- The server prepares folder changes in `$DATA_DIR/skills-staging`, outside the mount.
