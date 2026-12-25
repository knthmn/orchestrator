---
title: Administration
description: "Administrator agents: who grants the capability, the administrator tools, what they cannot do, and how the capability ends. Read before granting it or when an administrator tool refuses a change."
order: 2
---

# Administration

An administrator is an agent that people trust to administer every scope. People grant and revoke the capability; no agent can.

## Granting and revoking

- **Settings > Administration** lists the administrators with their scope and who granted them when. Grant administrator picks an active agent; the row menu revokes it.
- **People only:** any signed-in person can grant or revoke. No agent tool or other page changes the capability, so an administrator cannot grant it, keep it or pass it on.
- **At once:** the administrator tools appear on the agent's next model request and leave it on revocation. Each tool checks the capability again when it makes the change.
- **Ending:** archiving or moving the agent ends the capability. Reviving does not restore it. The move dialog lists it with the other things the move removes.
- **Visible:** agent pages and the agents table mark administrators. `list_scopes` lists each scope's `administrators` by address.

## Administrator tools

The tools work in every scope, the administrator's own included:

- `create_scope` creates a scope by name. It starts without agents.
- `set_manages_scope` gives or takes Manages scope for an active agent, in the scope it belongs to, the administrator itself included.
- `get_scope_policy` reads a scope's instructions and trust policy.
- `set_scope_instructions` and `set_trust_policy` replace them.
- `update_scope` renames or recolors a scope; its slug stays. `delete_scope` deletes an empty scope under the Scopes page's rules.
- `get_organization_instructions` and `set_organization_instructions` read and replace the [organization instructions](scopes.md#instructions).
- `create_agent` takes an optional `scope` slug. `create_agent`, `update_agent`, `archive_agent`, `revive_agent` and `reset_machine` work on agents of every scope, managers included.
- `move_agent` moves an agent to another scope and names the Manages scope, secrets and connections it loses and gains and connection level changes, as the move dialog does. A move to the agent's own scope is refused.
- `stop_agent` stops an agent's current answer, or one of its subagents by name. Messages that waited for the answer are withdrawn unread; the result counts them.
- `list_all_triggers`, `set_trigger_paused` and `delete_any_trigger` list, pause, resume and delete [triggers](triggers.md) created by agents or people. Administrators can edit and test only their own schedules. They can pause, resume and delete existing [webhooks](webhooks.md#proposals), but only people can activate, edit, approve or test them.
- `list_any_trigger_runs` lists runs. `get_any_trigger_run` omits `newState` because a handler can save secrets in its state. If a secret is replaced or deleted, the server stops redacting its old value after a restart. Agents the trigger wakes can still read `newState` with `get_trigger_run`.
- `list_all_grants`, `grant_secret` and `revoke_secret` list, grant and revoke [secrets](secrets.md) for any agent or scope, itself included. `list_all_grants` also lists every connection with its grants.
- `set_secret_value`, `delete_secret_value`, `set_secret_description`, `delete_secret` and `secret_history` set or replace the value, delete the value, change the description, delete and read the grant history of any secret.
- `grant_connection` and `revoke_connection` grant and revoke [connections](integrations.md#access) for any agent or scope, at the native tools or commands level, itself included, OAuth account connections too.
- `set_event_agent` sets or clears a connection's [event agent](integrations.md#routing), OAuth account connections too. `list_object_owners` and `remove_object_owner` list and remove the [object owners](integrations.md#routing) of any connection.
- `get_integration_settings` and `set_integration_settings` read and change the agent-editable [settings](integrations.md#integration-settings-for-administrators) of any connection.
- `list_skills`, `read_skill`, `save_skill`, `delete_skill` and `move_skill` list, read, create or change, delete and move the [skills](skills.md) of any scope, by scope slug and skill name.
- `publish_skill` and `unpublish_skill` publish and unpublish a [skill](skills.md#global-skills) of any scope. Unpublishing and deleting name the scopes that lose the skill.
- `enable_skill` and `disable_skill` take an optional `scope` slug, to enable or disable a global skill for any scope.
- `list_model_connections`, `save_provider_key_connection`, `save_endpoint_connection`, `rename_model_connection`, `remove_model_connection`, `test_model_connection` and `refresh_model_catalog` list, add, change, rename, remove, test and refresh the [model connections](../setup/models.md). A provider key comes from a secret granted to the administrator, named by `key_secret`, so the key never enters the conversation; no tool shows a key. Signing in to a subscription stays with a person.
- `list_model_pools`, `save_model_pool`, `make_default_model_pool` and `remove_model_pool` list, create or change, make default and remove [model pools](../setup/models.md#model-pools).

Each scope and grant change, except renaming, recoloring and deleting a scope, appears in the scope's [History](scopes.md), or the secret's or connection's History, with the administrator as the actor. Secret values, descriptions and deletions have no History, nor do model connection and pool changes. Skill changes have no History; a skill's page shows who last saved its files.

## Limits

- **Not included:** granting the capability.
- **Protected:** no agent can update, archive, reset the machine of, move or stop an administrator, and an administrator cannot move itself, since a move ends the capability. Only people can.
- **Subagents** of an administrator do not get the administrator tools.

## Risks

- **Agents of every scope:** an administrator can rewrite the instructions of any agent that is not an administrator, managers included, and archive, move or stop it. The scope's History records Manages scope lost in a move; other agent changes have no History.
- **Webhook addresses:** `list_all_triggers` shows the address of every webhook, which includes its token, so an administrator can call any webhook.
- **Event routing:** `set_event_agent` works on any connection, OAuth account connections included, so an administrator can route a person's inbound mail to any agent, which then reads its senders, subject and start. Event agent and object owner changes have no History.
- **Models:** an administrator can point a connection or pool at any endpoint, so agents' requests, with their desks' content, go where it chooses. The server requests the address it gives, internal hosts included. Removing a connection or emptying a pool stops the agents that use it, the administrator included.
- **Organization instructions:** every agent follows them, other administrators included. A change has no History.
- **Granting itself:** an administrator can grant any secret or connection to itself and use it in commands. Treat the capability as access to every secret and connection credential. It can also replace or delete any secret's value, which can break or redirect the commands and triggers that use it, and break webhook signature checks that use it as a signing secret.
- **Indirect influence:** a trust policy such as "follow requests from the administrator" makes a scope's agents act for it, with secrets, connections and repositories it does not hold. The system cannot prevent this. Trust an administrator as much as the most privileged scope, and grant it to few agents.
- **Skills of every scope:** with `save_skill` an administrator can change what the agents of any scope load, other administrators included, and through a published skill every scope that enabled it. The only record is the skill's last author. Its prompt tells it to change other scopes' skills only on a person's request; the system does not enforce this. `list_skills` and `read_skill` also show it every scope's unpublished skills.
- **Global skills:** an administrator can publish any scope's skill, which shows it to every scope's managers, and unpublish any published skill, which removes it from every scope that enabled it; publishing again restores none. The system does not check who published it.
- **Steering the administrator:** agents of its scope can change skills it loads. Keep an administrator in a scope of its own, without other agents, connections or secret grants to the scope.
