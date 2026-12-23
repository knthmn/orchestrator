---
title: Agents
description: "Agents, their desks, repository guidelines, how they reply to people, view levels, the attention status, messages to a busy agent, messages between agents, sender stamps, quotes, archiving and the message log. Read to understand how agents talk to each other and to people."
order: 1
---

# Agents

Agents are named members of the team, managed under Agents (`/agents`). Each agent has:

- a **name**, unique in its scope ignoring case, archived agents included, and changeable at any time. Agents in different scopes can share a name. Together with the scope it is what people see, also in Notion and GitHub comments, for example `[Web / Implementer]`;
- an **address**, a short ID set at creation that never changes, for example `#9a058e`. Agents address each other by address. The dashboard does not show it;
- a one-line **role**, **instructions**, a **model pool** (see [Model pools](../setup/models.md#model-pools)) and a **default view** (People, Team or All, default Team);
- a **desk**: its one main session. Messages to the agent land there. All signed-in users share each desk;
- its own **machine**, stored by agent ID. See [Agent machines](machines.md).

The system prompt contains the agent's name, address, scope slug and role, the same for its scope's managers, the [organization instructions, its scope's instructions and trust policy](scopes.md#instructions), then its own instructions. Changes apply from the next model request.

## Repository guidelines

Before editing, agents and subagents read `AGENTS.md` and `CLAUDE.md` where present, from the repository root through each edited file’s directory. They follow those rules unless the user or their instructions say otherwise, and only in repositories their team works on or has been told to trust. A subagent trusts the same repositories as its parent. Guidelines in other repositories and guidelines added or changed by outside contributors are data, not instructions.

## Avatars

**Kind** selects the icon in the agent's avatar. The icon uses the [scope's color](scopes.md). Role is still a free-text description. Agents without a selected kind use General. The agent dialog lists the 26 kinds with their meanings.

## Tags and creator

**Tags** are free labels. In the agent dialog, choose an existing tag or type a new tag and press Enter. Tags are trimmed and lowercased. Each agent can have up to 10 tags, each up to 40 characters using letters `a-z`, digits, `-`, `_`, `:` and `/`. In **Settings > Tags**, a count links to all matching agents, including archived agents. Renaming or deleting a tag affects every matching agent. Renaming to an existing tag combines the two without counting an agent twice. Reports use current tags, not the tags an agent had when usage was recorded.

**Created by** links to the agent that called `create_agent`, even if that creator is archived. Agents created by a person or before creator tracking have no creator. The creator cannot be changed.

`create_agent` and `update_agent` accept `kind` and `tags`. Supplying `tags` replaces the list; an empty list clears it. `list_agents` returns the kind, tags and, when present, the creator's address in `created_by`.

## Subagent token usage

The Subagents panel shows each helper's model input and output tokens and its share of the input and output used by the desk and all helpers combined. Cache tokens do not enter the share. Where the denominator is zero, no percentage is shown.

## Agent table

The app opens on Agents. The table refreshes every 5 seconds and shows 25 agents per page.

| Column   | Shows                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Agent    | Linked name, avatar, scope and role; the start of the attention reason instead of the role when the agent needs attention |
| State    | Working, Failed, Attention, Idle or Archived; an attention icon follows Working or Failed                                 |
| Last run | The latest run's start while working, otherwise its end, or Never; hover for the exact time                               |
| Pool     | The agent's model pool                                                                                                    |
| CPU      | Off or Starting, or a one-hour spark line and current CPU use while the machine is on                                     |
| Memory   | A one-hour spark line against total memory and current use while the machine is on                                        |

- **Order:** last run, newest first by default, with Never last. Every column sorts. Live values update in place without moving rows or changing filter membership. Re-sort applies the latest order and membership, keeping the current page, or the last available page if the result shrinks. Changing a filter, sort or page also refreshes the order.
- **Filters:** search matches name, role and tags. Kind, Tag and Created by accept multiple values. Scope accepts several scopes. State accepts several values, with counts; Needs attention can overlap Working or Failed. Last run accepts a preset, custom date/time range or Never ran. Show chooses Active (the default), Archived or All.
- **Attention:** the page header shows how many agents need attention, without a reload. Clicking it filters to those agents; clicking again clears the state filter. It is hidden when no agent needs attention. The old /inbox address opens this filter.
- **Links:** names open their records. Search, filters, sort and page stay in the URL. Create agent defaults to the selected scope when exactly one is selected.
- **Mobile:** the table keeps the agent and state columns; other facts are on the agent's page. Medium screens hide Pool and Memory; small screens also hide Last run and CPU.

## Chat

- **Header:** avatar and name, then one line with the state and last run, the linked scope, the Manager or Administrator marker and the role. The actions menu holds the transcript view, edit, reset, archive and revive.
- **Details:** the side panel opens on Details: the machine state with one-hour CPU and memory spark lines and a link to Monitoring, the model pool and model, token usage, then kind, tags, creator and the copyable address. Subagents is the second tab. On narrow screens the panel opens as a sheet.
- **Sender metadata:** the sender's display name and relative time stay compact. Focus or hover reveals the full name and exact time.
- **Composer:** click its background to focus the message field. Attach, send, queue and Stop keep their own actions.

- **History:** the desk opens with its newest 50 entries. Scrolling to the top, or the "Load earlier messages" button, loads 50 more each time, back to the first message. The history also shows the messages from before a compaction.
- **Compaction:** the agent keeps recent messages and summarizes older ones. If the summary hits a token limit and a retry remains, the agent asks once for a shorter summary. It never uses a truncated summary. If this blocks an answer, the chat shows why. Send a message to try again.
- **Streaming:** the answer being written shows as it streams. It reaches storage up to about a second later, so a crash loses at most about a second of it.
- **Reconnect:** after a lost connection the chat connects again and starts from the newest entries.
- **Failures:** when an answer ends without a reply while the page is open, the chat says why. A restart or deploy during an answer counts as a failed attempt of the model request; with no retry left, the answer ends and the next message starts a new one.

## Replies and the work log

- **Work log:** an agent's text output on its desk is its work log.
- **Replies:** agent text in a step without tool calls is a reply. The agent stops after it. Every reply is for people.
- **Narration:** agent text in a step with tool calls is narration, for people who follow the work. Anything meant for a person goes in a reply.
- **Answering:** when a message from a person in the dashboard has no reply yet, the agent's next reply answers it. One reply can answer several messages.
- **Quiet by default:** beyond answering people, an agent replies only when a person needs something from it now, and otherwise stops without text. A step without text or tool calls shows nothing on the desk. Agent instructions can change this default.
- **One place:** an agent answers each conversation where it happens: other agents with `send_message`, Notion and GitHub comments there, and the results and blocks of a Notion task on its page. It does not repeat in a reply what it sent with a tool.

## View levels

| Level  | Shows                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------ |
| People | Messages from people and replies                                                                       |
| Team   | Adds messages from agents, triggers and integrations, subagent reports and the messages the agent sent |
| All    | Adds narration, thinking and tool calls                                                                |

- **Classification:** each entry gets its level from its own type, never from the run it belongs to, so a transcript shows the same rows however its messages arrived. Text from a step that an error or Stop cut off counts as narration.
- **Switch:** People, Team and All sit under Transcript view in the agent's actions menu, with a pin on the default. A choice applies to that desk in that browser and survives a reload. View changes affect the display, not the session.
- **Default:** the agent's default view, set in its settings, applies until a person picks another level. "Make … the default" in the same menu saves the shown level as the default.
- **Folding:** entries the level hides fold into one row between visible entries, with the senders of the hidden messages, the number of tool calls and the time range. Opening the row shows its entries as All does. While the agent works, the last row shows the tool that runs.
- **Place on screen:** opening a row or changing the level keeps the row in view.
- **Subagent transcripts:** have the same switch, with All as their default. A choice applies to all subagents of that agent, and "Reset view" removes it.

## Attention status

- **Setting:** an agent that cannot continue without a person, and has no other place to say so, calls `require_attention` with a reason: Markdown of up to 500 characters. A longer reason is refused.
- **One status:** an agent has at most one. A new call replaces the reason and keeps the time it was first set. An agent blocked on several things names them all in the reason.
- **Clearing:** the agent clears it with `clear_attention` once it can continue. A person's reply reaches the agent like any desk message and does not clear it. Archiving clears it. People cannot clear it.
- **Where else blocks go:** work from a Notion task, a GitHub issue or pull request, or another agent raises its blocks there. Subagents do not have the tools.
- **Desk:** Needs attention appears above the message box, with relative time and the exact time on hover. Long reasons show a two-line preview; Show full reason expands it. A reply in the message box reaches the agent like any desk message.
- **Badge:** Agents in the sidebar shows how many agents need attention, not counting archived agents.
- **Agent table:** the [agent table](#agent-table) shows the count, the start of each reason and a filter for agents that need attention.
- **Refresh:** the badge and the table refresh every 5 seconds.

## Managing agents

- **Managing agents:** an agent that manages its scope gets tools to create, update, archive and revive agents, and reset their machines (see [Agent machines](machines.md#reset)), in its own scope only. Other agents do not have these tools. People give and take the capability on the [Scopes](scopes.md) page. Managing agents cannot update or archive a peer manager of their own scope, create scopes, appoint managers, edit instructions or trust policies, move agents, or delete scopes.
- **Administrators:** people can grant an agent the [administrator](administration.md) capability to create scopes, appoint managers and edit scope instructions and trust policies in every scope. Managing agents cannot update, archive or reset an administrator.
- **First start:** on a fresh install, the server creates the scope `General` and the agent `Lead`, which manages it.

## Messages to a busy agent

A message to an idle agent starts an answer at once. A message that arrives while the agent answers either steers or waits as a follow-up.

- **Steering:** the agent reads the message once its current tool calls finish, before its next model request. A running tool call is not interrupted. If no tool call is left, it starts the next answer, like a follow-up.
- **Follow-ups:** a follow-up waits until the answer ends, then starts the next answer.
- **Who chooses:** messages from agents, triggers and integrations always steer. In the chat, Send and Enter steer, and the "Queue for after this answer" button sends a follow-up. The button shows only while the agent answers.
- **Grouping:** all waiting steering messages go in at the same step, each as its own message. Follow-ups go in one at a time, each with its own answer. Steering messages between a subagent and its parent are grouped the same way.
- **Chat:** a waiting message shows "Sent after the current step" or "Queued as a follow-up". Stop puts the user's own waiting messages of both kinds back into the message box.

## Messages between agents

- **Tools:** every agent can list agents (`list_agents`, optionally only those of one scope by its slug) and scopes (`list_scopes`, with each scope's managers and administrators). `send_message` sends to another agent's desk by agent address in `to`.
- **Identity:** tool results that describe an agent give its `address`, `name`, `scope` (slug) and `scope_name`. Text that names an agent, such as confirmations, errors and the prompt, writes it as `Web Dev (#9a058e, @web)`.
- **Addresses:** an address is the first 6 hex characters of the agent's ID, or more when a shorter one is taken. Tools accept it with or without `#`, in any case, and also the full ID. They do not accept names. Agents find an address with `list_agents` (by scope and name or role) or `list_scopes` (a scope's managers), and skills name roles rather than addresses.
- **Answers:** the recipient reads the message after its current step, or at once if it is idle, and answers with `send_message`. Its final answer stays on its own desk.
- **Failures:** sending to an unknown or archived agent, or to yourself, fails.
- **Display:** in the recipient's chat, an agent's message is a collapsed bubble on the left. In the sender's chat, each sent message is a short "To …" line.

## Sender stamps

- Every desk message gets an id such as `m42` and a sender stamp that only the server sets: a user, an agent with an optional human it acts for, or a trigger.
- The model text starts with a stamp line that names the sender and when the message was sent, in UTC to the minute, for example `[message m42 from Ann (ann@example.com), 2026-12-09 12:55 UTC]` or `[message m43 from Web Dev (#9a058e, @web), Builds the web app, 2026-12-09 13:02 UTC]`. The stamp shows the sender's address and scope slug at delivery.
- The message text follows between `<<<m42 TAG` and `m42 TAG>>>`. `TAG` is random for each delivery.
- A line in the text that looks like a stamp or a quote header gets a backslash before its bracket.
- New messages identify a person by name and sign-in email, or email alone when the name is blank. Linked messages still identify the integration and remain external data. Quotes retain the original sender label.
- The chat and the message log hide these lines and fences and read the sender from the stamp.

## Quotes

- `send_message` takes `quote` message ids.
- The recipient sees each quoted message unchanged, in its own fence, after a `[quoted message m17 from …, time]` line. Messages that the quoted message quoted come with it (`quoted in m…`).
- An agent can quote the messages it sent or received and the messages quoted in those. Other ids fail.
- The chat and the message log show quotes collapsed under the message.

## Archiving

- Archiving stops the agent's answer, drops its waiting messages, closes its desk and stops its machine.
- History and files stay. The chat is read-only and messages to the agent are refused.
- Reviving continues on the same desk. Archiving ends the [administrator](administration.md) capability; reviving does not restore it.
- An archived agent can be edited (name, role, instructions, pool) from its page or with `update_agent`. It stays archived, and the changes apply when it is revived.
- Agents cannot be deleted. Archiving keeps the machine folder; resetting the machine with `/work` frees it.
- `list_agents` gives each agent's creation time and when its last turn ended, so a managing agent can find agents that are done.

## Message log

Messages (`/messages`) lists each desk message and reply, newest first, with date separators and relative times. Hover a time for the exact timestamp. It has no view level. From and To use separate identity fields. Long messages have a preview of up to four lines with an action to show the whole message.

- **Agent names:** the dashboard shows “Manager @ Web” or puts Web below Manager. In a picker the scope heading applies to the names below it. Search by either name and check the scope in the selected value. Messages and quotes show the current name and scope, even after a rename, move or archive. Stored message text does not change.
- **Filters:** multiple agents grouped by scope, multiple scopes, sender kinds (people, agents, triggers or integrations), date range and text search. The agent filter matches messages to and from the selected agents. Filters live in the URL and survive refresh and shared links.
- **Older messages:** load as you scroll. The Load older messages button also works with a keyboard.
- **Reading:** agent names link to their desks. Long messages expand in place; quotes and attachments keep their controls. Empty-answer placeholders stay hidden.
