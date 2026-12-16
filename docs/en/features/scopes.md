---
title: Scopes
description: "The scope tree, which agents, secrets, skills, triggers and memory each scope sees, and default agents. Read when work crosses scopes."
order: 2
---

# Scopes

Scopes form a tree, such as teams and projects in an organization. See [Agents](agents.md) for managing and default agents.

## The Scopes page

The Scopes page (`/scopes`) shows the tree on the left and one scope on the right. `/scopes/<slug>` selects a scope; `/scopes` selects the root. On a narrow screen, `/scopes` shows the tree and a scope opens on its own.

- **Tree:** each scope shows its default agent, marked "inherited" when it comes from a scope above, and its number of active agents. The filter matches names and slugs and keeps the scopes above each match. Long labels stay compact; focus or hover a tree link to read the full scope and default-agent names.
- **Header:** the scope's path, name, color and slug. Add scope creates a child of the selected scope. The menu opens dialogs to rename the scope or change its color, set its default agent, move it or delete it. The root cannot be moved or deleted.
- **Facts:** linked default agent, managers and parent. An inherited default links to the scope it comes from. Managers of scopes above also manage this scope. The manager count opens a searchable, paged list of linked agents grouped by their scope, including inherited managers.
- **Agents:** avatar, name, role, [model pool](../setup/models.md) and state for each agent. The first five show; Show more expands the list. The row menu opens the desk, gives or takes Manages scope, makes an active agent the default, or moves it. Archived agents show on request. Agents here and below opens the Agents page filtered to the scope and its descendants.
- **Resources:** full-row links to Raw secrets, Skills, Triggers, Memory and Integrations, filtered to the selected scope and its descendants. Summary counts cover the selected scope itself and, where labelled inherited, its ancestors, not descendants. They also show missing secret values, paused or failing triggers, and missing integration credentials. Resource pages show each record's ownership and inheritance details.
- **Linked objects:** objects owned by this scope or its agents, with links to the owner and relative ownership times. GitHub and Notion references link to their external pages. The first five show; Show more expands the list. Agent-owned objects show at most the newest 50 per integration.
- **Instructions:** the scope's own text and the texts it inherits, root first. Edit instructions changes only the selected scope's text. See [Scope instructions](#scope-instructions).
- **History:** scope creation, moves, Manages scope changes and default agent changes, newest first. Each entry names the actor and time; agent names link to their desks. Hover over or focus a relative time for the exact time. Older and Newer page through the history. Earlier changes are not reconstructed.
- **Dialogs:** a new scope previews its generated slug. The agent move picker omits the agent's current scope; its descendants remain valid destinations, and the dialog lists grants and trigger targets the move removes. The delete dialog lists blockers with links and allows deletion only when the scope is empty.
- **States:** loading shows skeleton rows; a failed list or action offers Retry without clearing form input.

## Move a scope

On Scopes, open a non-root scope and select **More actions > Move scope**. Only a signed-in person can move scopes. Choose a new parent outside the branch. The name must be unique among the new siblings, ignoring case.

- **Review:** check every descendant, including archived agents on revival. The branch keeps its links, agents, desks, files, resources and explicit defaults. The new ancestors supply managers, inherited defaults, instructions, skills, searchable memory and access. Shared ancestors still apply. Desk view levels are display filters, not access controls.
- **Credentials:** a previously hidden grant can become usable. An eligible key is not an agent grant, but agents can select eligible keys for their triggers. Integration commands need a separate grant on the effective connection and can copy its credentials.
- **Blocked moves:** resolve any grants, trigger targets or agent connections that would fall outside their owner's tree. A timer or webhook in the moving branch keeps its targets. A trigger left behind may need a different target. Wait for pending integration deliveries affecting the branch to finish. If access changed or a scope operation is busy, retry and review again.
- **Events:** a new inherited default can receive messages for the scope, its owned objects and archived owners. Claims leaving their connection's tree require explicit release. Events may go to a container owner or the connection's default, or stop arriving.
- **Reverse:** History records both parents, who moved the scope and when. Move it back through a fresh review. This does not restore released claims, stop running commands or recall messages or copied data. Rotate exposed credentials at the provider.

## Scope instructions

Each scope has an instructions text, empty by default, for short rules that every agent in it must always have.

- **In the prompt:** an agent's system prompt shows the non-empty texts of its scope and each scope above it, root first, after its identity and before its own instructions. Each text is headed with its scope's name and slug. An agent in a sibling scope does not see them.
- **Changes** apply from each agent's next model request, also during a turn.
- **Limit:** at most 4000 characters. A longer text is refused. Leading and trailing whitespace is removed before the length is checked.
- **Size:** every text is part of every request of every agent below it. A text of 4000 characters adds about 1000 tokens to each of their requests. Keep the texts to rules needed on every turn; procedures go in [skills](skills.md).
- **People** edit the text of any scope, the root's included, on the Scopes page.
- **Managing agents** read any scope's text with `get_scope_instructions`, and change the texts of the scopes strictly below their own with `set_scope_instructions`. An empty text removes them. They cannot change the text of their own scope or a scope above it, so they cannot rewrite the rules they work under. `list_scopes` marks the scopes that have instructions.

## Rules

- **Root:** there is one root scope, `Organization` (`@organization`) by default. It can be edited but not deleted.
- **Names:** a scope's name is unique among its siblings. Its slug is made from the name at creation and never changes.
- **Colors:** each scope has a color: gray, violet, pink, teal, olive or sand. It shows on the avatars of its agents (see [Agents](agents.md#avatars)), and as a dot next to the scope's name in scope links, scope pickers and filters, the scope tree and the agents table. They avoid the colors of agent states. A new scope gets the color fewest scopes use, other than gray, which the root has by default.
- **Membership:** every agent belongs to one scope, chosen at creation, the root by default. `list_agents` shows each agent's scope, and the system prompt names the agent's own scope.
- **Moving agents:** only the Scopes page moves an agent to another scope. A move removes the agent's grants of secrets it can no longer see, and removes it as a target of triggers outside the new scope's branch. A trigger left without targets is paused. The dialog lists what the move removes.
- **Agent tools:** `list_scopes` marks the scopes that the calling agent manages. A managing agent's `create_agent` takes a scope slug, its own scope by default. It creates, updates, archives and revives agents only in its scope or below. See [Starting a project](#starting-a-project) for scope creation and manager setup. A manager cannot update or archive another manager of its own scope.
- **Integrations:** native tools use the nearest connection. Native reach and each command grant can apply only to their scope or include descendants. Commands always need a separate grant on the same effective connection. See [Native and command access](integrations.md#native-and-command-access).
- **Owned objects:** a scope can own external objects, such as a repository or a project page, through `claim_object` with `scope` by an agent that manages it. Events on them wake the scope's current default agent. See [Integrations](integrations.md#routing).
- **Deleting:** a scope cannot be deleted while it has scopes below it, agents (archived ones included), secrets, skills, triggers, integrations or memory entries. Objects the scope owns are released, so their events wake the default agent again. Deleted triggers of the scope move to its parent.

## Starting a project

A managing agent can set up a project without a person:

1. Call `create_scope` with `parent` (a managed scope's slug) and `name`. This creates only the scope, strictly below the caller's scope.
2. Call `create_agent` in that scope with `default: true` and `manages: true`. The new agent becomes its default agent and manager together.

- **Manager changes:** `set_manages_scope` takes an agent address and `manages` (true or false). The target must belong to a scope strictly below the caller's own. An agent cannot promote itself or add a peer manager to its own scope.
- **Default changes:** `set_default_agent` takes a scope slug and an agent address. The target must be an active agent of that exact scope. A manager may change the default of its own scope or a scope below it. `agent: null` clears the default so it inherits from the parent; the root always needs a default.
- **People only:** moving scopes, moving agents and deleting scopes. Only a person can change Manages scope for an agent in the caller's own scope or above. A refusal names the rule and points to a person who can make the change.
- **History:** scope creation, moves, Manages scope changes and default agent changes record who made them and when. There is no approval step. People undo a change through the existing actions on the Scopes page.
