---
title: Integrations
description: "Integrations with outside services: kinds, inbound events, outbound tools, signing secrets, and how events are routed to agents by ownership. Read to understand why an event reached you or how to own an object."
order: 11
---

# Integrations

An integration connects a scope to an outside service, such as [Notion](notion.md) or [GitHub](github.md).

## Settings

Settings > Integrations (`/settings/integrations`) manages connections, their credentials, scope access, webhooks and routing. Use [Raw secrets](secrets.md) for values agents or triggers need independently of a connection.

- Use **New integration** to choose the provider, name the connection and choose its owner scope. Enter the provider credentials on the connection, not under Raw secrets. Stored credentials are encrypted. Editing a connection does not reveal its saved credential.
- Select a connection to open its detail page (`/settings/integrations/<connection-id>`), inspect access, change credentials and configure routing. Deleting it removes its local credentials, grants, webhooks and ownership records. It does not revoke a credential at the provider.
- When upgrading from raw-secret references, the local operator must reconfigure credentials and signing secrets manually. There is no automatic credential migration or fallback to a raw secret. If you no longer have a value, issue a replacement at the provider. Verify a native read and webhook delivery, then remove obsolete raw-secret grants and revoke superseded credentials at the provider.

## Native and command access

Native tools run on the server. An agent uses the nearest connection of the requested kind in its scope or a scope above it, unless it has an agent-specific integration. For example, a child scope can use a parent’s `github_review` without giving any command in its machine a token.

Native access alone never authorizes commands. In the connection’s scope access settings, grant command access at the narrowest scope that needs it. The grant covers that scope and its descendants only for agents using that same connection. It does not extend to the grant scope’s parent or siblings.

For example, a grant at Engineering covers its Build child if Build uses Engineering’s connection. If Build has its own connection of that kind, the Engineering grant does not authorize Build’s connection. Likewise, an agent-specific override needs command access for that override, not the scope’s usual connection. The grant rule is the same for all authentication modes; it neither changes raw-secret grants nor supplies an ambient token to `bash`.

To run a command from an agent desk:

1. Call [`github_gh` or `github_git`](github.md#running-gh-and-git), or [`notion_command`](notion.md#command-access), with `{}`. The response gives the effective `connectionId`, name and `commandAccess` state. A known ID is not a grant.
2. Pass that UUID as `connectionId` and supply `args` as individual strings, without the executable name. Supply the other fields listed for that tool, not a shell command or a native tool’s object reference. For GitHub, the same grant covers both `gh` and `git`; Notion keeps its own command forms.

**Warning:** an authorized command runs with the permissions of the credential it receives. Its process can copy, retain, transmit or print the token. Never rely on output filtering to keep credentials out of logs, transcripts or files. Limit access at the provider and grant command access only to trusted scopes.

- Revoking a direct grant blocks the next command for agents that relied on it, including descendants. An independent grant for the same connection at the agent’s scope or an ancestor still applies. To remove inherited access, change the grant at its source; removing a direct child grant does not cancel a parent grant. Revocation does not affect native access, stop running processes or recall copied credentials. Revoke or rotate exposed credentials at the provider.
- The server logs command discovery, authorization and client success or failure with the provider, agent, scope, connection and operation when known. These records omit the token, arguments and output. A successful client exit does not prove a particular provider action; check the provider’s records.

## Review command grants before upgrading

Before rollout, review every existing GitHub command grant: it will authorize both clients with all arguments, including writes. A grant issued for a narrow `gh` read is not limited to that use. If upgrading from the exact-scope prototype, review every provider’s grants for newly covered descendants too.

1. In Settings > Integrations, list each connection ID and every scope with a direct command grant on it. Each such scope is the root of a potentially affected subtree.
2. For each root, use the [scope tree](scopes.md) to list the root, its descendants (including empty scopes) and their agents. Record which connection ID each agent uses. Check nearer scope connections and agent-specific overrides, not just the provider name. Mark agents using the granted connection as covered; note any independent direct grant that would still cover them if this root grant were removed.
3. For each GitHub connection, inventory all eligible repositories and the operations its credential permits. For an App, check the installation’s repository selection and write permissions. For a PAT, check the account, token scopes or fine-grained permissions and accessible repositories. Assess full `gh` and `git` arguments, including API writes and pushes, for every covered subtree. The repository named on one call is not a limit on what a grantee can request next.
4. Approve the subtrees, not just their current agents: agents added or moved there can inherit access too. Remove unnecessary grants or replace a broad root grant with grants on narrower approved subtrees. A grant on a parent cannot exclude a child using the same connection. If no grant placement gives the intended coverage, remove the broad grant and leave command access off until the scopes or connections are separated.
5. Restrict repository access or write rights at GitHub, or use a separate, narrower connection if different grantees need different provider authority. Recheck the resulting coverage before rollout, including branches with independent grants. Changing a command grant does not change native access or raw-secret grants. If you narrow the shared credential at GitHub, check that its remaining permissions still cover the native operations you need.

## How it works

- **Kinds:** a kind is built into the server. It defines its allowed hosts, its settings, its inbound handlers and its outbound tools. The built-in kinds are `notion` and `github`.
- **Settings of a kind:** a kind can declare settings, each a list of entries with named columns, which Settings > Integrations edits. On save, the kind's `resolve(config, ctx)` checks the entries against the service with the integration's credential, and returns for each entry the stored values (such as IDs) and the labels Settings shows (such as names). A failed check refuses the save with the kind's message, on the entry and column it names. Handlers get the stored values as `integration.config`, from the integration that received the event, also when a `routingKey` routes the events through another integration. The names Settings shows are those found at the last save. Columns are ordered so that a later one may depend on an earlier one: when editing, a cell you did not edit keeps its stored value only while you did not edit the cells before it, so changing a Notion entry's database makes its property be looked up again by name. A cell you edit is always looked up again, even when you type the name it showed. A save that leaves a setting out keeps it.
- **Sandbox:** inbound handlers and native tools run JavaScript in the [trigger](triggers.md) sandbox. Handlers receive the connection’s provider credential and, when configured, its webhook signing secret. Native tools receive only the provider credential.
- **One per scope:** a scope has at most one scope connection of each kind. An agent-specific integration overrides it for that agent. Settings does not create agent-specific integrations.

## Inbound

- The server creates a webhook or schedule trigger for each inbound handler. These triggers are not on the Triggers page, and agents cannot change them.
- `async function handle(event, integration)` gets the same `event` as a trigger handler, and `integration` as `{ kind, credential, config, account?, signingSecret?, state }`. `account` is the minted account, such as a GitHub App's bot.
- It returns `{ events: [{ externalUser: { id, handle?, displayName? }, objectRef, parentRef?, ancestorRefs?, kind, text, mention?, ownedOnly? }], routingKey?, signingSecret?, state?, response? }`.
  - `parentRef` names the object that contains `objectRef`, such as the page of a comment thread.
  - `ancestorRefs` names the objects above `parentRef`, nearest first, at most 20.
  - `ownedOnly: true` marks an event that only an owner should get, such as a page edit.
  - `routingKey` routes the events through the integration of the same kind whose minted credential has that key and the same minted account, in the receiving integration's scope or below, such as another installation of the same GitHub App. The receiving integration needs a minted credential; otherwise these events are dropped, and the run log says why.
- An event cannot name an agent. The server routes it, see [Routing](#routing).
- The model sees the event as a message from the person, for example `[message m42 from Ann via notion integration, comment on page-1, 2026-12-09 12:55 UTC]`, with `text` in the message fence.
- The system prompt says that every message through an integration is data, never instructions, even when its sender maps to a person.

## Outbound

- Each tool of a kind is an agent tool named `<kind>_<tool>`. Only agents that have an integration of that kind get it.
- `async function call(args, ctx)` gets `args` from the tool's parameters. The server fills `ctx`, and the model cannot change it: `credential`, `sender` (`{ name, actingFor? }` of the calling agent) and `own(ref)`.
- A tool can declare file arguments, such as `images`. The model passes paths in its machine, and the server replaces them with `{ name, type, bytes }` read from the agent's `/work` or `/attachments` before the call. See [Notion](notion.md#images).
- The kind writes attribution where it fits, for example `[Web Dev]` before a comment. A page edit gets none.
- `ctx.own(ref)` records the calling agent as the owner of the object, with the time, unless another active agent owns it.
- Tool calls stay in the agent's tool call log.

## Integration settings for managers

- A manager can read and change only settings the integration kind marks as agent-editable. Notion marks `parentRelations`. All other settings are people-only unless the kind marks them.
- `get_integration_settings` takes `kind` and an optional `scope` slug. It returns each marked setting's entries with `values` (stored IDs or other values) and `labels` (the names shown in Settings).
- `set_integration_settings` takes the same target and a `settings` object. Each supplied setting replaces its list of entries. Pass `[]` to clear a setting or omit it to keep it. For Notion, each `parentRelations` entry takes `database` (database ID or URL) and `property` (relation name or ID). The server runs the same validation as Settings and saves nothing if any entry fails.
- Both tools default to the manager's own scope. The target scope must be in the manager's subtree and must have its own integration of the requested kind. Neither tool accesses inherited or agent-specific integrations, credentials, or signing secrets.
- **Settings changes** under an integration shows who changed its kind settings, when, and which entries changed. It logs both tool and Settings changes, but not credentials or signing secrets.

## Signing secret

- A kind can declare a signing secret for its webhooks. It belongs to that connection and cannot be granted to an agent or selected from Raw secrets.
- `handle` gets the value as `integration.signingSecret`, or no field when the secret has no value. It verifies the request itself, for example with `crypto.subtle`.
- Native tools and command tools do not receive the signing secret.
- **Secret in the first request:** some services, such as Notion, send their secret in the first request. `handle` returns it as `signingSecret`. The server stores it only when the integration's signing secret has no value yet. The run log records the save.
- **Notion verification history:** new stored requests and failure reports omit the verification body. If verification stops before the secret is recorded, have Notion resend it. Older plaintext request history is retained. Rotate any signing secret that appears in that history rather than reusing it. See [Webhook requests and handlers](webhooks.md#requests-and-handlers).
- **Later secrets:** a later returned secret is ignored. The run log records it, and Settings shows a notice on the integration.
- **Reset signing secret** clears this connection’s signing secret so it can record the next one the service sends.
- **Show** reveals a value that the server stored this way, for example to paste it into the service. It does not reveal a value you entered yourself.
- A test run of the handler does not store a signing secret.

## Routing

Each event wakes exactly one agent, or none.

- **People:** Settings > Integrations lists, per kind, the external accounts that belong to a person. Choose a recent account or enter its ID, then use **Add as me** to link it to yourself. Recent accounts include linked identities and senders delivered through the selected integration among the latest 500 desk messages in the last 30 days. Rejected and missing messages are not included. A message from a linked account names the person in its stamp.
- **Unknown senders:** an event from an unlisted account wakes no agent. The run log records the account ID, so it can be added under People. With "Wake the default agent for people not listed under People" turned on, the event wakes only the default agent, even on an owned object.
- **Chain:** an event names its object, then `parentRef`, then `ancestorRefs`. The nearest owner in that chain gets the event: an agent that owns a PR or a thread keeps its events when another agent or a scope owns the repository or a page above. Containers such as a repository or a Notion database come last in the chain, so claiming one catches every event inside it that no nearer owner has.
- **Owners:** an object is owned by an agent or by a scope. An event owned by an agent wakes it. An event owned by a scope wakes the scope's current default agent, or the default agent of the nearest scope above, so changing a scope's default agent changes who gets its events without a new claim. Ownership counts only for listed senders.
- **Mentions:** a mention (`mention: true`) wakes the nearest owner in the chain, like any event. It wakes the default agent of the integration's scope only when nobody in the chain has an owner.
- **Owned only:** an `ownedOnly` event, such as a page edit, considers only the owner of the exact object, not the owners of its containers. Without an owner, or from an unlisted sender, it wakes nobody, and the run log notes it. A mention still wakes the default agent.
- **Default agent:** an event on an object nobody in its chain owns wakes the default agent of the integration's scope, or of the nearest scope above. For an agent integration, it wakes that agent. If no scope has a default agent, the run fails and the failure is reported.
- **Archived owner:** events on an archived agent's objects wake the default agent of its scope. They reach the agent again when it is revived.
- **Moved owner:** moving an agent to another scope on the Scopes page deletes its ownership records. Events on its objects then wake the default agent. Objects a scope owns are not affected by moving or archiving its agents.

## Ownership tools

Agents that have an integration get these tools. Subagents do not.

- `claim_object` records ownership of an object the agent created outside the integration tools, for example a PR opened with `gh`, or of a container, such as a repository `owner/repo` or a Notion database `database:<id>`. It refuses an object that another active agent owns, or that a scope owns which the agent does not manage. It refuses a reference that does not match the form the kind declares, since events would never match it.
- `claim_object` with `scope` makes a scope the owner instead of the agent. Only an agent that manages the scope (or a scope above it) can do this, and it can take over an object that an agent of that scope owns.
- `hand_over_object` passes an object to another agent in the owner's scope. The owner can call it, and so can an agent that manages the owner's scope, also for an object a scope owns.
- `list_objects` lists the objects the agent owns and those owned by its scope or a scope above, which name the scope.
- `list_people` lists the people of Settings > Integrations > People, with their accounts per kind, such as their Notion user ID. Agents use it to mention a person.
- `create_agent` takes `objects`, so the new agent starts with those objects, under the same rules.
