---
title: Agents
description: "Agents, their desks, how they answer, messages and questions to people, messages to a busy agent, messages between agents, sender stamps, quotes, archiving and the message log. Read to understand how agents talk to each other and to people."
order: 1
---

# Agents

Agents are named members of the team, managed under Agents (`/agents`). Each agent has:

- a **name**, shown in the dashboard and changeable;
- a **slug**, made from the name at creation (`Web Dev` → `web-dev`). It never changes. Agents address each other by slug;
- a one-line **role**, **instructions** and a **model tier** (`small`, `medium` or `large`);
- a **desk**: its one main session. Messages to the agent land there. All signed-in users share each desk;
- its own **machine**, stored by agent ID. See [Agent machines](machines.md).

The system prompt contains the agent's name, slug, role and instructions. Changes apply from the next model request.

## Agent table

The Agents page lists agents in a table, refreshed every 5 seconds:

| Column   | Shows                                                                                                                                          |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent    | Name, open question count, New message, slug and role, and the start of the newest question or unread message                                  |
| Scope    | The agent's scope, with "(manager)" when the agent manages it                                                                                  |
| Tier     | Small, Medium or Large                                                                                                                         |
| State    | Working while the desk answers, Last turn failed until the next turn starts, Idle, or Archived, and whether the machine is on, starting or off |
| Last run | When the desk's last answer ended, "Now" while it answers, or "Never". Hover for the exact time and how long it took                           |
| Memory   | Used and total memory of the running machine (see [Agent machines](machines.md#behavior))                                                      |
| CPU      | CPU use of the running machine                                                                                                                 |

- **Order:** agents with open questions come first, newest question first, then the others in creation order. A click on a column header sorts by it; a second click reverses the order, and a third returns to the default order.
- **Filters:** a text filter matches name, slug and role. A scope filter narrows the table to a scope and the scopes below it. Show picks active agents (the default), archived agents or all agents.
- **Summary:** a line above the table counts the agents shown, their running machines, the memory those use and the agents working now.
- **Links:** a click on a row opens the agent's desk. Filters and sort are kept in the page address.

## Answers and messages to people

- **Work log:** an agent's text output on its desk is its work log. People read it to follow the work, but it is not addressed to anyone.
- **Messages to people:** anything a person should read, including answers to people, goes through `message_people`. It posts Markdown text of up to 20,000 characters and can quote up to 10 messages, as `send_message` does. Subagents do not have the tool.
- **On the desk:** a message to people shows as its own "To people" bubble with its time and its quotes collapsed under it, also between the tool calls of a long run.
- **Unread:** the agent list marks an agent with a message you have not read, with the start of the message. Opening the agent's desk marks it read for you only. Archived agents show no unread.

## Questions to people

- **Asking:** when an agent needs a decision, approval or answer from a person to continue, it calls `ask_people`. A question is Markdown of up to 2,000 characters, with up to 6 one-line options of up to 80 characters and up to 10 quoted messages. It can be buttons only, which needs options. The tool returns the question's id, such as `q12`. Subagents cannot ask.
- **The card:** the desk shows the question as a card with its quoted messages, one button per option, and a text box unless it is buttons only. An answered card shows who answered, the answer and the time. A withdrawn card says so.
- **Answering:** any signed-in user answers, by clicking an option, typing in the card, or writing in the desk's composer. The composer answers the newest open question that takes typed answers, says which one above the box, and keeps any attached files with the answer. A buttons-only question takes only one of its options. Older open questions stay open.
- **One answer:** the first answer wins. A question that is answered or withdrawn takes no more answers; a late answerer sees who answered first, or that it was withdrawn, and keeps their text.
- **What the agent gets:** an ordinary desk message from the person, followed by the question it answers (see Sender stamps). It steers a running agent or waits as a follow-up, as the person chooses, like any message.
- **Withdrawing:** an agent withdraws a question it no longer needs with `withdraw_question`. Archiving an agent withdraws its open questions.
- **Badge:** Agents and Inbox in the sidebar show how many questions are open, counting only agents that are not archived.
- **Agent list:** agents with open questions come first in the [agent table](#agent-table), with the count and the start of the newest question.
- **Inbox:** the Inbox page lists open questions across all agents, newest first, with the same answer controls as the card. A scope filter narrows it to a scope and the scopes below it, and a link opens the agent's desk at the question. It lists at most the newest 200. A question someone answers, or starts to answer, stays in their inbox with its outcome, and with any text they did not send, until they remove it or leave the page. The badge, the list and the inbox refresh every few seconds.

## Managing and default agents

- **Managing agents:** an agent that manages its scope gets tools to create, update, archive and revive agents, and to declare, grant and revoke secrets, in its scope and the scopes below. Other agents do not have these tools. Settings > Scopes gives and takes the capability. A managing agent cannot change scopes, move agents, or give the capability or default agents.
- **Default agents:** Settings > Scopes sets the default agent of a scope, one of its own agents. Messages addressed to the scope reach it. A scope without one uses the default agent of the nearest scope above. The root scope always has one. The sidebar's first agent entry (`/agents/default`) opens the root's default agent.
- **Locked defaults:** a scope's default agent cannot be archived or moved until another agent is the default. Below the root, removing the scope's default also works.
- **First start:** on a database without agents, the server creates the agent `Lead` (`lead`), which manages the root scope and is its default agent. The slug `lead` has no other special meaning.

## Messages to a busy agent

A message to an idle agent starts an answer at once. A message that arrives while the agent answers either steers or waits as a follow-up.

- **Steering:** the agent reads the message once its current tool calls finish, before its next model request. A running tool call is not interrupted. If no tool call is left, it starts the next answer, like a follow-up.
- **Follow-ups:** a follow-up waits until the answer ends, then starts the next answer.
- **Who chooses:** messages from agents, triggers and integrations always steer. In the chat, Send and Enter steer, and the "Queue for after this answer" button sends a follow-up. The button shows only while the agent answers.
- **Grouping:** all waiting steering messages go in at the same step, each as its own message. Follow-ups go in one at a time, each with its own answer. Steering messages between a subagent and its parent are grouped the same way.
- **Chat:** a waiting message shows "Sent after the current step" or "Queued as a follow-up". Stop puts the user's own waiting messages of both kinds back into the message box. A waiting answer that Stop takes back opens its question again.

## Messages between agents

- **Tools:** every agent can list agents (`list_agents`) and scopes (`list_scopes`, with each scope's default agent). `send_message` sends to another agent's desk, by agent slug in `to`, or by scope slug in `scope` for the scope's default agent.
- **Replies:** the recipient reads the message after its current step, or at once if it is idle, and replies with `send_message`. Its final answer stays on its own desk.
- **Failures:** sending to an unknown or archived agent, or to yourself, fails.
- **Display:** in the recipient's chat, an agent's message is a collapsed bubble on the left. In the sender's chat, each sent message is a short "To …" line.

## Sender stamps

- Every desk message gets an id such as `m42` and a sender stamp that only the server sets: a user, an agent with an optional human it acts for, or a trigger.
- The model text starts with a stamp line, for example `[message m42 from Ann]` or `[message m43 from Web Dev (@web-dev), Builds the web app]`.
- The message text follows between `<<<m42 TAG` and `m42 TAG>>>`. `TAG` is random for each delivery.
- An answer to a question ends its stamp line with `, answer to question q12`, and is followed by a `[question q12 that you asked]` line and the question in its own fenced block.
- A line in the text that looks like a stamp, a quote header or a question line gets a backslash before its bracket.
- The chat and the message log hide these lines and fences and read the sender from the stamp.

## Quotes

- `send_message` takes `quote` message ids.
- The recipient sees each quoted message unchanged, in its own fence, after a `[quoted message m17 from …, time]` line. Messages that the quoted message quoted come with it (`quoted in m…`).
- An agent can quote the messages it sent or received and the messages quoted in those. Other ids fail.
- The chat and the message log show quotes collapsed under the message.

## Archiving

- Archiving stops the agent's answer, drops its waiting messages, closes its desk and stops its machine.
- History and files stay. The chat is read-only and messages to the agent are refused.
- Reviving continues on the same desk.
- Agents cannot be deleted.

## Message log

Messages (`/messages`) lists, newest first, each message that landed on an agent's desk, from any sender, each message to people, from the agent to People, and each final answer. The agent filter matches messages to and from the agent.
