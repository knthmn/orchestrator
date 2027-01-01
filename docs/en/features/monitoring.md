---
title: Monitoring
description: "Read system and agent graphs and interpret their filters, groups, units and gaps."
---

# Monitoring

Open **Monitoring** after **Triggers**. The page has three tabs, each with its own address: **System** (`/monitoring/system`, the default), **Agents** (`/monitoring/agents`) and **Plans** (`/monitoring/plans`). System and Agents each have their own range; the default is 24 hours. Choose a preset or enter a custom range in your local time zone. The URL keeps the range and, on Agents, the filters and group. Agents keeps its filters while you visit System.

## System

App memory, host swap, running machines and working agents. These are system-wide and do not follow agent filters. Select the (i) after a count graph's title to read what it counts.

## Agents

Machine memory and busy machines, then output tokens, input tokens, model calls, errors, fallbacks and list-price cost.

- **Scope**, **Tag**, **Kind** and **Agent** each accept several values. Filters together narrow the selection.
- **Group by** is **None** by default, which shows one line. **Scope** uses each agent's own scope. **Kind** and **Tag** use current membership, even for past usage; an agent can count in several tag lines, and the total counts it once. **Model** applies to model graphs only.
- Groups are added largest first until **Other** holds at most a tenth of the total, up to eight lines. **Other** shows how many groups it combines.
- Input tokens include cache reads and writes; the heading shows the cached share.

Hover or tap a graph to read each group at that time, largest first, with the total.

## Plans

One row group per subscription connection that reported quota, and one row per window, such as 5-hour and weekly. Plans has no range: it counts windows, not time.

- **Current window** charts the readings of the window so far, from its start to its reset. The shaded part is the time that has passed. A dashed line continues at the window's average rate and ends labelled "on pace N%" at the reset, or "runs out in N" (amber) where it reaches 100%. In the first quarter of a window, no forecast shows. Point at or tap the chart to read the time and used value, or the forecast value past the last reading. **Faster in the last hour** appears when use in the last hour ran at least 1.4 times the window's average rate; the forecast then uses the faster rate if it runs out sooner.
- **Past windows** shows one bar per window, always spanning the last 12 weekly windows or the last 7 days of 5-hour windows, so a plan with less history leaves the left part empty. The height is the last reading before the reset, so it can be slightly low. Red bars ran out. A dashed line marks typical (median) use and a solid line the highest. Hover or focus a bar for its dates, final use and when it ran out.
- A plan is **Overused** when weekly limits ran out in at least 2 of the past weeks, and **Underused** when typical weekly use is under 50% over at least 4 weeks.
- Windows group by account and by the reset time that the provider reported; after a new sign-in, the newest account's window is current. Readings without a reset time are left out. Time spent blocked or on a fallback after running out is not recorded.

## Lines, gaps and peaks

Recorded idle time and a measured zero both draw a line at zero. For each token or cost graph, the tooltip shows **No reading** at a gap where calls were recorded but none supplied that value. Totals include only available amounts. The heading shows **No reading** when every call lacks the value or the range has no recordings.

A gray band means nothing was recorded, for example while the app was stopped. On a single machine's graph, a hatched band means the machine was off. Only the widest band of each kind is labelled.

A dotted line marks the peak when the series varies. For system and single-machine graphs it uses the highest reading inside a bucket, so a short spike stays visible on long ranges.

Machine graphs sum per-machine bucket averages. One busy machine means one fully utilized machine. Counter graphs show the bucket amount per hour; the heading shows the amount across the whole range. Time labels use the browser's time zone. Partial totals show how many calls reported the field. See [Metrics history](metrics.md) for retention and collection limits.

On an agent page, hover, focus or tap a machine fact to inspect the last hour. The graphs refresh every 10 seconds. The link below the graph opens Monitoring for that agent.
