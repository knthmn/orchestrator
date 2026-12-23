---
title: Skills
description: "Skills in /skills: local skills of a scope, global skills and enabling them, saving, limits, moving skills and the prompt. Read before creating, changing, moving or enabling a skill."
order: 10
---

# Skills

A skill is a procedure for agents, stored as a folder in the [Agent Skills](https://agentskills.io) format. The folder holds a `SKILL.md` and optional other files, such as scripts. `SKILL.md` starts with front matter with `name` (equal to the folder name) and `description`, followed by the steps. Agents create and edit skills in `/skills`, and [administrators](administration.md) with `save_skill`. The dashboard shows them under Skills (`/skills`), where people read, publish, move and delete them.

## Scopes

- **Ownership:** every skill belongs to one [scope](scopes.md). An agent sees the skills of its own scope and the [global skills](#global-skills) its scope enabled.
- **The mount:** each machine mounts one `/skills` folder with those skills. A skill's path is `/skills/<name>/`.
- **New skills:** a folder that an agent creates in `/skills` belongs to the agent's scope. Every agent of the scope can create, edit and delete its skills.
- **Names:** a name is unique within a scope. Two scopes can each have a skill with the same name; each agent sees the one of its own scope.
- **Propagation:** all machines read the same host folder of each scope. A change to a skill reaches every running machine of its scope, and of the scopes that enabled it, at once. The prompt is rebuilt at each model request.
- **Scope moves:** when an agent moves to another scope on the Scopes page, its `/skills` shows the new scope from the next file operation, without a restart. Moving a skill to another scope is done on the Skills page, or by an administrator with `move_skill`.
- **Administrators:** an [administrator](administration.md) lists, reads, creates, changes and deletes the skills of any scope with `list_skills`, `read_skill`, `save_skill` and `delete_skill`.

## Global skills

- **Publish:** a person publishes a skill on its page in the dashboard, or an [administrator](administration.md) with `publish_skill`. It becomes global: every scope can find it. Publishing enables it nowhere. Only people and administrators publish and unpublish.
- **Enable:** a scope uses a global skill only after it is enabled for that scope. A manager enables one for its own scope with `enable_skill` and disables it with `disable_skill`; people on the **Scopes** tab of the skill page, and [administrators](administration.md) with the tools' `scope`, enable and disable for any scope. Enabling gives no right to change the skill: it still belongs to its owner scope.
- **Use:** an enabled global skill appears at `/skills/<name>/` and is read-only there: writing, deleting or renaming it fails with "read-only file system". Other skills of the owner scope stay hidden.
- **Edit:** agents of the owner scope edit and delete a published skill like any other skill of their scope, and changes reach every scope that enabled it at once. Nothing asks for approval. Agents of other scopes propose changes by message to an agent of the owner scope.
- **Find:** `list_global_skills` lists published skills with ID, name, owner scope, whether the caller's scope enabled it, and description. `query` searches names and descriptions; `id` also returns that skill's `SKILL.md`. Every agent has it.
- **Names:** within a scope a name means one skill. Enabling is refused when the scope has its own skill or folder, or another enabled global skill, with that name. Creating or moving in a skill with the name of an enabled global skill is refused too, and a folder an agent creates with that name is not saved. Two published skills of different scopes may share a name.
- **Unpublish, delete and move:** allowed while other scopes use the skill; the dialog, and the result of `unpublish_skill`, lists the scopes that lose it. Unpublishing removes all enablements, and publishing again restores none. Moving keeps the enablements, except the new owner's own.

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

- Each desk's system prompt has a `skills` section. It lists the name, description and `SKILL.md` path of every skill the agent sees, and says how to save a new skill. A published skill of the agent's scope is marked "global, used by other scopes"; an enabled global skill is marked "global, read-only" with its owner scope.
- A skill with missing or invalid front matter is still saved, and the prompt lists it with its problem.
- Managers also get instructions for `list_global_skills` and `enable_skill`.
- Changes apply from the next model request.

## Dashboard

- The Skills page lists each skill once, with its owner scope, the scopes that use it and the time of its last change. Skills with the same name in different scopes are separate rows. A skill with a problem shows the problem in place of its description.
- Search matches names and descriptions. The scope filter accepts several scopes and lists the skills that they own or use. **Global** lists only published skills, to find skills to enable. The filters combine. Sort by skill, owner or last change with the column headings. Search, filters, sort and page are kept in the URL.
- A skill's page (`/skills/<scope-slug>/<name>`) opens on the **Content** tab with `SKILL.md`. A skill with several files has a file tree, with a search above 10 files. Markdown is rendered, and other text files are highlighted. Links from a Markdown file to other files of the skill open them on the page. A binary file shows its type, when known, and its size. The open file and tab are kept in the URL.
- The page does not edit files or create skills. Ask an agent of the owner scope, or an administrator, to do that.
- The **Scopes** tab enables a published skill for a scope, lists the scopes that use it and disables it for each one. A skill that is not published offers **Publish** there.
- The actions menu has **Publish** or **Unpublish**, **Move to scope** and **Delete skill**. A move is refused when the target scope has, or uses, a skill with the same name.

## Storage

- Skills are stored in the database. At start, the server writes every skill to `$DATA_DIR/skills/<scope-id>/<name>/` and removes other folders in the scope folders.
- Files changed in `$DATA_DIR/skills` on the host, outside a machine, are overwritten at the next start.
- The server prepares folder changes in `$DATA_DIR/skills-staging`, outside the mount.
