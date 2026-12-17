---
title: Monitoring
description: "Read system and agent graphs and interpret their filters, groups, units and gaps."
---

# Monitoring

Open **Monitoring** after **Triggers**. The page has two tabs, each with its own address: **System** (`/monitoring/system`, the default) and **Agents** (`/monitoring/agents`). Each tab has its own range; the default is 24 hours. Choose a preset or enter a custom range in your local time zone. The URL keeps the range and, on Agents, the filters and group. Agents keeps its filters while you visit System. Plan quota is in **Settings > Model providers**.

## System

App memory, host swap, running machines and working agents. These are system-wide and do not follow agent filters. Select the (i) after a count graph's title to read what it counts.

## Agents

Machine memory and busy machines, then output tokens, input tokens, model calls, errors, fallbacks and list-price cost.

- **Scope**, **Tag**, **Kind** and **Agent** each accept several values. Scopes include child scopes. Filters together narrow the selection.
- **Group by** is **None** by default, which shows one line. **Scope** uses each agent's own scope. **Kind** and **Tag** use current membership, even for past usage; an agent can count in several tag lines, and the total counts it once. **Model** applies to model graphs only.
- Groups are added largest first until **Other** holds at most a tenth of the total, up to eight lines. **Other** shows how many groups it combines.
- Input tokens include cache reads and writes; the heading shows the cached share.

Hover or tap a graph to read each group at that time, largest first, with the total.

## Lines, gaps and peaks

A recorded zero draws on the baseline. A gray band means nothing was recorded, for example while the app was stopped. On a single machine's graph, a hatched band means the machine was off. Only the widest band of each kind is labelled.

A dotted line marks the peak when the series varies. For system and single-machine graphs it uses the highest reading inside a bucket, so a short spike stays visible on long ranges.

Machine graphs sum per-machine bucket averages. One busy machine means one fully utilized machine. Counter graphs show the bucket amount per hour; the heading shows the amount across the whole range. Time labels use the browser's time zone. Partial totals show how many calls reported the field. See [Metrics history](metrics.md) for retention and collection limits.

On an agent page, hover, focus or tap a machine fact to inspect the last hour. The graphs refresh every 10 seconds. The link below the graph opens Monitoring for that agent.
