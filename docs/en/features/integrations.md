---
title: Integrations
description: "Integrations with outside services: kinds, inbound events, outbound tools, signing secrets, and how events are routed to agents by ownership. Read to understand why an event reached you or how to own an object."
order: 11
---

# Integrations

An integration connects a scope to an outside service, such as [Notion](notion.md), [GitHub](github.md), [GitLab](gitlab.md) or [Plane](plane.md), or to an account linked through [OAuth](oauth.md).

## Settings

Settings > Integrations (`/settings/integrations`) manages connections, their credentials, scope access, webhooks and routing. Use [Raw secrets](secrets.md) for values agents or triggers need independently of a connection.

- Use **New integration** to choose the provider, name the connection and choose its owner scope. Enter the provider credentials on the connection, not under Raw secrets. Stored credentials are encrypted. Editing a connection does not reveal its saved credential.
- Search the list by name, mode, scope or agent, and filter it by one or more scopes, including child scopes.
- Select a connection to open its detail page (`/settings/integrations/<connection-id>`), inspect access, change credentials and configure routing. Deleting it removes its local credentials, grants, webhooks and ownership records. It does not revoke a credential at the provider.
- When upgrading from raw-secret references, the local operator must reconfigure credentials and signing secrets manually. There is no automatic credential migration or fallback to a raw secret. If you no longer have a value, issue a replacement at the provider. Verify a native read and webhook delivery, then remove obsolete raw-secret grants and revoke superseded credentials at the provider.

## Native and command access

Native tools run on the server. A scope connection defaults to **This scope only**. Choose **Include child scopes** to share native tools with descendants that use this connection. An agent-specific connection takes precedence over a scope connection. Otherwise, the nearest scope connection of the requested kind wins: if it does not reach the caller, there is no fallback to another account.

Command grants are separate. Add a direct command grant at the scope that needs it, then choose whether it applies only there (the default) or also to descendants. A command requires both native access and a command grant for the same connection. Neither grants a raw-secret key, permits delegation or supplies an ambient token to `bash`.

For example, Engineering shares a GitHub connection with Build and Docs. A local-only command grant at Build lets Build run commands, but Docs only gets native tools. If Docs has its own GitHub connection, an Engineering command grant cannot authorize it. Review the affected scopes and agents before saving a change. Narrowing native reach leaves direct command grants recorded but unusable where the connection no longer applies. Widening reach can reactivate them.

To run a command from an agent desk:

1. Call [`github_gh` or `github_git`](github.md#running-gh-and-git), [`gitlab_glab` or `gitlab_git`](gitlab.md#running-glab-and-git), [`notion_command`](notion.md#command-access), [`plane_command`](plane.md#command-access) or [`oauth_command`](oauth.md#running-commands) with `{}`. The response gives the effective `connectionId`, name and `commandAccess` state. A known ID is not a grant.
2. Pass that UUID as `connectionId` and supply `args` as individual strings, without the executable name. Supply the other fields listed for that tool, not a shell command or a native tool’s object reference. For GitHub, the same grant covers both `gh` and `git`, and for GitLab both `glab` and `git`; Notion keeps its own command forms.

**Warning:** an authorized command runs with the permissions of the credential it receives. Its process can copy, retain, transmit or print the token. Never rely on output filtering to keep credentials out of logs, transcripts or files. Limit access at the provider and grant command access only to trusted scopes.

- Revoking a direct grant blocks the next command for agents that relied on it, including descendants. An independent grant for the same connection at the agent’s scope or an ancestor still applies. To remove inherited access, change the grant at its source; removing a direct child grant does not cancel a parent grant. Revocation does not affect native access, stop running processes or recall copied credentials. Revoke or rotate exposed credentials at the provider.
- The server logs command discovery, authorization and client success or failure with the provider, agent, scope, connection and operation when known. These records omit the token, arguments and output. A successful client exit does not prove a particular provider action; check the provider’s records.

## Existing access on upgrade

Upgrading from inherited native and command access preserves the reach of each existing connection and direct grant. New records start local. To change an existing source, edit it in **Scope access** and check the preview. Inbound event routing is unchanged.

Before enabling full GitHub command access, review each existing grant. A grant originally issued for a `gh` read authorizes both `gh` and `git`, including writes, on every repository available to that connection.

1. In Settings > Integrations, list each connection and its direct command grants. Review each source’s scope, whether it includes descendants, and who uses that connection. Check agent-specific and nearer scope connections, independent grant sources, and empty scopes where agents might be added later.
2. Check repository selection and permissions at GitHub. A command can request any repository available to the App installation or PAT, not just the one named on a previous call. Reduce provider permissions or use a separate connection if grantees need different repository or write access. Check native operations before narrowing a shared credential.
3. Revoke unneeded grants or narrow their reach and check the preview. A narrower child grant does not cancel an independent parent grant.

### Before upgrading from exact-scope command grants

The exact-scope and inherited-grants versions can have identical rows. Verify the source policy before upgrading. If prior grants were exact-scope, keep the application offline until the operator has explicitly set those grants to local-only and checked the expected recipients. The inherited-grants upgrade path alone would widen them.

## How it works

- **Kinds:** a kind is built into the server. It defines its allowed hosts, its settings, its inbound handlers and its outbound tools. The built-in kinds are `notion`, `github`, `gitlab`, `plane` and `oauth`. An `oauth` connection is created by signing in, not with a credential; a Google account connection also adds the Gmail tools. See [OAuth accounts](oauth.md).
- **Service URL:** a kind for a self-hosted service can name one single-entry setting column as its service URL. Saving requires an https URL with a public host name, and that host joins the kind's allowed hosts for this connection's handlers, tools and setting checks only. Changing the URL requires entering the credential again, and replacing the credential checks the settings again.
- **Settings of a kind:** a kind can declare settings, each a list of entries with named columns, which Settings > Integrations edits. On save, the kind's `resolve(config, ctx)` checks the entries against the service with the integration's credential, and returns for each entry the stored values (such as IDs) and the labels Settings shows (such as names). A failed check refuses the save with the kind's message, on the entry and column it names. Handlers get the stored values as `integration.config`, from the integration that received the event, also when a `routingKey` routes the events through another integration. The names Settings shows are those found at the last save. Columns are ordered so that a later one may depend on an earlier one: when editing, a cell you did not edit keeps its stored value only while you did not edit the cells before it, so changing a Notion entry's database makes its property be looked up again by name. A cell you edit is always looked up again, even when you type the name it showed. A save that leaves a setting out keeps it.
- **Sandbox:** inbound handlers and native tools run JavaScript in the [trigger](triggers.md) sandbox. Handlers receive the connection’s provider credential and, when configured, its webhook signing secret. Native tools receive only the provider credential and the connection's setting values.
- **One per scope:** a scope has at most one scope connection of each kind. An agent-specific integration overrides it for that agent. Settings does not create agent-specific integrations. OAuth account connections are the exception: a scope can hold several, and each reaches agents by its own reach, without a nearest-wins choice.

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
- `async function call(args, ctx)` gets `args` from the tool's parameters. The server fills `ctx`, and the model cannot change it: `credential`, `config` (the connection's setting values), `sender` (`{ name, actingFor? }` of the calling agent) and `own(ref)`.
- A tool can declare file arguments, such as `images`. The model passes paths in its machine, and the server replaces them with `{ name, type, bytes }` read through the agent's machine from its `/work` or `/attachments` before the call. See [Notion](notion.md#images).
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
- **Unknown senders:** an event from an unlisted account wakes no agent. The run log records the account ID, so it can be added under People. With "Wake the default agent for people not listed under People" turned on, the event wakes only the default agent, even on an owned object. Gmail is the exception: mail from any sender wakes the owner of its thread or mailbox, see [Inbound mail](oauth.md#inbound-mail).
- **Chain:** an event names its object, then `parentRef`, then `ancestorRefs`. The nearest owner in that chain gets the event: an agent that owns a PR or a thread keeps its events when another agent or a scope owns the repository or a page above. Containers such as a repository or a Notion database come last in the chain, so claiming one catches every event inside it that no nearer owner has.
- **Owners:** an object is owned by an agent or by a scope. An event owned by an agent wakes it. An event owned by a scope wakes the scope's current default agent, or the default agent of the nearest scope above, so changing a scope's default agent changes who gets its events without a new claim. Ownership counts only for listed senders.
- **Mentions:** a mention (`mention: true`) wakes the nearest owner in the chain, like any event. It wakes the default agent of the integration's scope only when nobody in the chain has an owner.
- **Owned only:** an `ownedOnly` event, such as a page edit, considers only the owner of the exact object, not the owners of its containers. Without an owner, or from an unlisted sender, it wakes nobody, and the run log notes it. A mention still wakes the default agent.
- **Default agent:** an event on an object nobody in its chain owns wakes the default agent of the integration's scope, or of the nearest scope above. For an agent integration, it wakes that agent. If no scope has a default agent, the run fails and the failure is reported.
- **Archived owner:** events on an archived agent's objects wake the default agent of its scope. They reach the agent again when it is revived.
- **Moved owner:** moving an agent to another scope on the Scopes page deletes its ownership records. Events on its objects then wake the default agent. Objects a scope owns are not affected by moving or archiving its agents.

## Ownership tools

Agents that have an integration get these tools. Subagents do not.

- `claim_object` records ownership of an object the agent created outside the integration tools, for example a PR opened with `gh`, or of a container, such as a repository `owner/repo` or a Notion database `database:<id>`. With kind `gmail` it takes a Gmail thread or mailbox of a reachable Google account connection, see [Inbound mail](oauth.md#inbound-mail). It refuses an object that another active agent owns, or that a scope owns which the agent does not manage. It refuses a reference that does not match the form the kind declares, since events would never match it.
- `claim_object` with `scope` makes a scope the owner instead of the agent. Only an agent that manages the scope (or a scope above it) can do this, and it can take over an object that an agent of that scope owns.
- `hand_over_object` passes an object to another agent in the owner's scope. The owner can call it, and so can an agent that manages the owner's scope, also for an object a scope owns.
- `list_objects` lists the objects the agent owns and those owned by its scope or a scope above, which name the scope.
- `list_people` lists the people of Settings > Integrations > People, with their accounts per kind, such as their Notion user ID. Agents use it to mention a person.
- `create_agent` takes `objects`, so the new agent starts with those objects, under the same rules.
