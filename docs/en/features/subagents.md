---
title: Subagents
description: "Anonymous helpers that an agent spawns for a piece of work, and how their reports come back."
order: 3
---

# Subagents

Every agent has a `subagent` tool to hand work to an anonymous helper. Only the spawner can reach a subagent. The tool has these actions:

- **spawn** starts a subagent with a name, a task, a model pool and a set of tools. The pool defaults to the agent's own. The tools are chosen from the agent's tools, all of them by default.
- **send** messages a subagent, to steer it while it works or to resume it when idle or stopped.
- **stop** stops its current work and its own subagents.
- **list** shows the spawner's subagents.
- **transcript** reads a subagent's latest messages.

## How it works

- Subagents never get the managing tools or the memory write tools. They keep `memory_search`, which shows the memory of their agent's scope. They can get `subagent` and spawn their own.
- A subagent works in the background, in its own conversation of the agent's desk session. It uses the agent's machine, files and mounts.
- Its final answer arrives as a message on its spawner's desk. A subagent's own subagent reports to that subagent, whose next answer goes up to its spawner.
- Reports are not in the message log.
- The desk's Stop button does not stop subagents or drop their waiting reports.
- Subagents and their reports survive a server restart. Archiving an agent stops its subagents.
- An agent can run any number of subagents. They share its files and processes.

## Dashboard

- The agent's chat shows each report as a message from the subagent.
- A subagent's transcript loads its history like the desk: the newest 50 entries first, then more on scroll.
- The agent page lists its subagents with task, pool, status and relative start time. Hover a row or open its transcript to see who started it; nested helpers also name their parent. A failed last run shows Failed in red. A running retry shows Working; a stopped subagent stays Idle. Wide workspaces reserve the right-hand list through loading, empty and error states. Smaller workspaces open it from **Subagents**.
- Opening a subagent shows its live, read-only transcript in place of the chat, with a Stop button while it works. The page URL names the open subagent (`?subagent=<id>`).
