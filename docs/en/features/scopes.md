---
title: Scopes
description: "The scope tree, which agents, secrets, skills, triggers and memory each scope sees, and default agents. Read when work crosses scopes."
order: 2
---

# Scopes

Scopes form a tree, such as teams and projects in an organization. Settings > Scopes (`/settings/scopes`) shows the tree, the agents of each scope, each scope's default agent, and whether each agent manages its scope. See [Agents](agents.md) for managing and default agents.

- **Root:** there is one root scope, `Organization` (`@organization`) by default. It can be renamed but not deleted.
- **Names:** a scope's name is unique among its siblings. Its slug is made from the name at creation and never changes.
- **Membership:** every agent belongs to one scope, chosen at creation, the root by default. `list_agents` shows each agent's scope, and the system prompt names the agent's own scope.
- **Moving agents:** only Settings moves an agent to another scope. A move removes the agent's grants of secrets it can no longer see, and removes it as a target of triggers outside the new scope's branch. A trigger left without targets is paused. The dialog lists what the move removes.
- **Agent tools:** `list_scopes` marks the scopes that the calling agent manages. A managing agent's `create_agent` takes a scope slug, its own scope by default. It creates, updates, archives and revives agents only in its scope or below. Agents cannot create or change scopes.
- **Deleting:** a scope cannot be deleted while it has scopes below it, agents (archived ones included), secrets, skills, triggers, integrations or memory entries. Deleted triggers of the scope move to its parent.
