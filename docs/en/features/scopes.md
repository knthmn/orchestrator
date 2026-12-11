---
title: Scopes
description: "The scope tree, which agents, secrets, skills, triggers and memory each scope sees, and default agents. Read when work crosses scopes."
order: 2
---

# Scopes

Scopes form a tree, such as teams and projects in an organization. See [Agents](agents.md) for managing and default agents.

## The Scopes page

The Scopes page (`/scopes`) shows the tree on the left and one scope on the right. `/scopes/<slug>` selects a scope; `/scopes` selects the root. On a narrow screen, `/scopes` shows the tree and a scope opens on its own.

- **Tree:** each scope shows its default agent, marked "inherited" when it comes from a scope above, and its number of active agents. The filter matches names and slugs and keeps the scopes above each match.
- **Actions:** Add scope below, Rename, Set default agent and Delete scope. The root cannot be deleted.
- **Default agent and managers:** the default agent and the scope it comes from. The managers are the managing agents of the scope and of the scopes above it, which manage this scope too.
- **Instructions:** the scope's own instructions, then those of each scope above, root first. Edit instructions changes the scope's own text. See [Scope instructions](#scope-instructions).
- **Agents:** the scope's agents with their state and Manager and Default marks. Each agent's menu opens its desk, allows or stops managing its scope, makes it the default agent, or moves it to another scope. Archived agents show on request. "Agents here and below" opens the Agents page filtered to the scope and the scopes below it.
- **Secrets and skills:** what the scope owns, then what it inherits, grouped by owning scope from the nearest to the root. A secret or skill with the name of one above is marked "Overrides", and the one above "Overridden".
- **Memory:** entry counts per category for the scope and each scope above.
- **Triggers:** the scope's own triggers. Triggers are not inherited.
- **Integrations:** for each kind, the integration that the scope uses, its own or the one of the nearest scope above. Below it, the objects that agents of the scope own, newest first, at most 50 per kind.
- **Links:** each section links to its page filtered to the scope. Scope names on the Agents, Skills, Memory, Triggers, Secrets and Integrations pages and on an agent's desk link back to the Scopes page.
- **Delete:** the dialog lists what keeps the scope from being deleted, with links, and allows Delete only when the scope is empty.

## Scope instructions

Each scope has an instructions text, empty by default, for short rules that every agent in it must always have.

- **In the prompt:** an agent's system prompt shows the non-empty texts of its scope and each scope above it, root first, after its identity and before its own instructions. Each text is headed with its scope's name and slug. An agent in a sibling scope does not see them.
- **Changes** apply from each agent's next model request, also during a turn.
- **Limit:** at most 4000 characters. A longer text is refused. Leading and trailing whitespace is removed before the length is checked.
- **Size:** every text is part of every request of every agent below it. A text of 4000 characters adds about 1000 tokens to each of their requests. Keep the texts to rules needed on every turn; procedures go in [skills](skills.md).
- **People** edit the text of any scope, the root's included, on the Scopes page.
- **Managing agents** read any scope's text with `get_scope_instructions`, and change the texts of the scopes strictly below their own with `set_scope_instructions`. An empty text removes them. They cannot change the text of their own scope or a scope above it, so they cannot rewrite the rules they work under. `list_scopes` marks the scopes that have instructions.

## Rules

- **Root:** there is one root scope, `Organization` (`@organization`) by default. It can be renamed but not deleted.
- **Names:** a scope's name is unique among its siblings. Its slug is made from the name at creation and never changes.
- **Membership:** every agent belongs to one scope, chosen at creation, the root by default. `list_agents` shows each agent's scope, and the system prompt names the agent's own scope.
- **Moving agents:** only the Scopes page moves an agent to another scope. A move removes the agent's grants of secrets it can no longer see, and removes it as a target of triggers outside the new scope's branch. A trigger left without targets is paused. The dialog lists what the move removes.
- **Agent tools:** `list_scopes` marks the scopes that the calling agent manages. A managing agent's `create_agent` takes a scope slug, its own scope by default. It creates, updates, archives and revives agents only in its scope or below. Agents cannot create or change scopes.
- **Owned objects:** a scope can own external objects, such as a repository or a project page, through `claim_object` with `scope` by an agent that manages it. Events on them wake the scope's current default agent. See [Integrations](integrations.md#routing).
- **Deleting:** a scope cannot be deleted while it has scopes below it, agents (archived ones included), secrets, skills, triggers, integrations or memory entries. Objects the scope owns are released, so their events wake the default agent again. Deleted triggers of the scope move to its parent.
