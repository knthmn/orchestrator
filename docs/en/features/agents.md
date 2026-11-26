---
title: Agents
description: "Agents, their desks, how they answer, messages to a busy agent, messages between agents, sender stamps, quotes, archiving and the message log. Read to understand how agents talk to each other and to people."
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

## Answers and messages to people

- **Work log:** an agent's text output on its desk is its work log. People read it to follow the work, but it is not addressed to anyone.
- **Messages to people:** anything a person should read, including answers to people, goes through `message_people`. It posts Markdown text of up to 20,000 characters and can quote up to 10 messages, as `send_message` does. Subagents do not have the tool.
- **On the desk:** a message to people shows as its own "To people" bubble with its time and its quotes collapsed under it, also between the tool calls of a long run.
- **Unread:** the agent list marks an agent with a message you have not read, with the start of the message. Opening the agent's desk marks it read for you only. Archived agents show no unread.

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
- **Chat:** a waiting message shows "Sent after the current step" or "Queued as a follow-up". Stop puts the user's own waiting messages of both kinds back into the message box.

## Messages between agents

- **Tools:** every agent can list agents (`list_agents`) and scopes (`list_scopes`, with each scope's default agent). `send_message` sends to another agent's desk, by agent slug in `to`, or by scope slug in `scope` for the scope's default agent.
- **Replies:** the recipient reads the message after its current step, or at once if it is idle, and replies with `send_message`. Its final answer stays on its own desk.
- **Failures:** sending to an unknown or archived agent, or to yourself, fails.
- **Display:** in the recipient's chat, an agent's message is a collapsed bubble on the left. In the sender's chat, each sent message is a short "To …" line.

## Sender stamps

- Every desk message gets an id such as `m42` and a sender stamp that only the server sets: a user, an agent with an optional human it acts for, or a trigger.
- The model text starts with a stamp line, for example `[message m42 from Ann]` or `[message m43 from Web Dev (@web-dev), Builds the web app]`.
- The message text follows between `<<<m42 TAG` and `m42 TAG>>>`. `TAG` is random for each delivery.
- A line in the text that looks like a stamp or a quote header gets a backslash before its bracket.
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
