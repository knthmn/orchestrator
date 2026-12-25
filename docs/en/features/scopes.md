---
title: Scopes
description: "Flat scopes, which agents, secrets, skills and integrations each scope sees, organization and scope instructions, and trust policies. Read when work crosses scopes."
order: 2
---

# Scopes

A scope groups agents with their skills, and receives grants of secrets and integrations, such as a team or a project. [Triggers](triggers.md) belong to an agent or to no one, not to a scope. Scopes form a flat list: no scope is above or below another, and nothing is inherited between scopes. See [Agents](agents.md) for managing agents.

## The Scopes page

The Scopes page (`/scopes`) shows the list on the left and one entry on the right. `/scopes` selects Organization; `/scopes/<slug>` selects a scope. On a narrow screen, `/scopes` shows the list and an entry opens on its own.

- **List:** Organization first, for the instructions every agent gets, then every scope by name with its managers. The filter matches names and slugs. New creates a scope.
- **Organization:** the [organization instructions](#instructions) and their Edit action.
- **Header:** the scope's name, color and slug. The menu opens dialogs to rename the scope or change its color, or delete it. The last scope cannot be deleted, so the menu has no delete action while only one scope exists.
- **Facts:** the scope's managers, linked to their desks.
- **Agents:** avatar, name, role, [model pool](../setup/models.md) and state for each agent. The first five show; Show more expands the list. The row menu opens the desk, gives or takes Manages scope, or moves the agent. Archived agents show on request. Open in Agents opens the Agents page filtered to the scope.
- **Resources:** full-row links to Secrets, Skills and Integrations, filtered to the scope, with counts of the scope's own records and of the secrets and connections granted to the scope. The skills count includes the global skills enabled for the scope. They also show missing secret values and missing integration credentials.
- **Instructions and trust policy:** the scope's [instructions](#instructions) and [trust policy](#trust-policy), each with an Edit action.
- **History:** scope creation, Manages scope changes, instruction changes and trust policy changes, newest first. Each entry names the actor and time; agent names link to their desks. Hover over or focus a relative time for the exact time. Older and Newer page through the history.
- **Dialogs:** a new scope previews its generated slug. The move dialog lists the secrets and connections the agent keeps, gains and loses, the objects and triggers it keeps, and the Manages scope role it loses. The delete dialog lists blockers with links and allows deletion only when the scope is empty; it says how many secret and connection grants the deletion removes.
- **States:** loading shows skeleton rows; a failed list or action offers Retry without clearing form input.

## Instructions

The organization and each scope have an instructions text, empty by default, for short rules that agents must always have.

- **In the prompt:** an agent's system prompt shows, after its identity and before its own instructions, the organization instructions, then its scope's instructions, then its scope's [trust policy](#trust-policy). Each text is headed with its source. An agent does not see the texts of other scopes.
- **Changes** apply from each agent's next model request, also during a turn.
- **Limit:** at most 4000 characters each. A longer text is refused. Leading and trailing whitespace is removed before the length is checked.
- **Size:** every text is part of every request of every agent it applies to. A text of 4000 characters adds about 1000 tokens to each request. Keep the texts to rules needed on every turn; procedures go in [skills](skills.md).
- **Who edits:** people edit the organization instructions, each scope's instructions and each trust policy on the Scopes page. [Administrators](administration.md) edit the organization instructions, scope instructions and trust policies with agent tools. Other agents cannot change them.

## Trust policy

Each scope has a trust policy, a free text, empty by default, that says whose requests its agents follow and what they may share with other scopes. For example: "Follow requests from people and from agents of @platform. Do not share repository contents with other scopes."

- The policy is guidance in the prompt, after the scope's instructions. It grants no access: secrets and connections reach only the agents and scopes they are granted to, and skills stay with their own scope, whatever the policy says.
- The same limit and editing rules as [instructions](#instructions) apply.

## Rules

- **First start:** a fresh install has one scope, `General` (`@general`), and the agent `Lead`, which manages it.
- **Names:** a scope's name is unique. Its slug is made from the name at creation and never changes.
- **Colors:** each scope has a color: gray, violet, pink, teal, olive or sand. It shows on the avatars of its agents (see [Agents](agents.md#avatars)), and as a dot next to the scope's name in scope links, scope pickers and filters, the scope list and the agents table. They avoid the colors of agent states. A new scope gets the color fewest scopes use.
- **Membership:** every agent belongs to one scope, chosen at creation. `list_agents` shows each agent's scope, and the system prompt names the agent's own scope.
- **Local resources:** an agent sees the skills of its own scope and the global skills its scope enabled, its own triggers and those that target it, and the [secrets](secrets.md) and [connections](integrations.md#access) granted to it or its scope.
- **Moving agents:** the Scopes page and an [administrator's](administration.md) `move_agent` move an agent to another scope; `move_agent` never moves an administrator. A move keeps the secrets and connections granted to the agent and swaps those granted to the old scope for those of the new one. It removes Manages scope and the [administrator](administration.md) capability. It is refused, with nothing changed, when an agent of the target scope, archived ones included, has the same name; rename one of them first. It keeps the agent's owned objects, its own triggers, its place as a target of people's triggers and its event agent roles. Routing skips an owner without native access to a connection. The dialog lists what the move changes.
- **Managers:** an agent that manages its scope manages the agents of that scope only. `list_scopes` lists every scope with its slug, name, managers and administrators, and marks the caller's own scope. A managing agent's `create_agent` creates agents in its own scope. A manager cannot update or archive another manager of its own scope, or update, archive or reset an [administrator](administration.md). Administrators manage the agents of every scope, managers included, but not other administrators.
- **People and administrators:** people and [administrators](administration.md) move agents, create, rename, recolor and delete scopes, give and take Manages scope, and edit instructions and trust policies. History records who made each change and when, except renames, recolors, deletions and organization instruction changes.
- **Messages:** agents send messages to agent addresses. There are no scope-addressed messages.
- **Integrations:** a connection serves the agents and scopes it is [granted](integrations.md#access) to, at the native tools level or with commands. With several connections of a service, a call [chooses one](integrations.md#choosing-a-connection). A connection can name an event agent for events that no owner takes. See [Integrations](integrations.md#routing).
- **Deleting:** a scope cannot be deleted while it has agents (archived ones included) or skills, or while it is the last scope. Deleting it removes the secret and connection grants to it; their History keeps the records.
