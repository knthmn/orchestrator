---
title: Subagents
description: "Anonymous helpers that an agent spawns for a piece of work, and how their reports come back."
order: 3
---

# Subagents

Every agent has a `subagent` tool to hand work to an anonymous helper. Only the spawner can reach a subagent. The tool has these actions:

- **spawn** starts a subagent with a name, a task, an optional model pool name and a set of tools. The pool defaults to the agent's own. The tools are chosen from the agent's tools, all of them by default.
- **send** messages a subagent, to steer it while it works or to resume it when idle or stopped.
- **stop** stops its current work and its own subagents.
- **list** shows the spawner's subagents.
- **transcript** reads a subagent's latest messages.

## How it works

- Subagents never get the managing tools, memory write tools or integration command tools (`github_gh`, `github_git`, `notion_command`, `oauth_command` and `plane_command`). They keep `memory_search`, which shows the memory of their agent's scope. They can get `subagent` and spawn their own.
- A subagent works in the background, in its own conversation of the agent's desk session. It uses the agent's machine, files and mounts. Excluding a command tool does not isolate a credential that a client has already saved there.
- Its final answer arrives as a message on its spawner's desk. A subagent's own subagent reports to that subagent, whose next answer goes up to its spawner.
- Reports are not in the message log.
- The desk's Stop button does not stop subagents or drop their waiting reports.
- Subagents and their reports survive a server restart. Archiving an agent stops its subagents.
- An agent can run any number of subagents. They share its files and processes.

## Dashboard

- The agent's chat shows each report as a message from the subagent.
- A subagent's transcript loads its history like the desk: the newest 50 entries first, then more on scroll.
- The agent page lists its subagents with who started each, its task, pool and status. The list is a side panel on wide screens, or behind the **Subagents** button.
- Opening a subagent shows its live, read-only transcript in place of the chat, with a Stop button while it works. The page URL names the open subagent (`?subagent=<id>`).
