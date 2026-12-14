---
title: Monitoring
description: "Read machine, token and quota graphs and interpret their filters, units and coverage."
---

# Monitoring

Open **Monitoring** after **Triggers**. The default is 24 hours grouped by scope. Choose a preset or enter a custom range in your local time zone. The URL keeps the range, group, scopes and agents. Group by **None** shows one total line. The Scope and Agents filters each accept several values; scopes include child scopes, and both filters together narrow the selection. Follow a machine graph link to filter to one agent, and clear the Agents filter to return to all agents.

- **Scope** includes child scopes. Groups use each agent's own scope. Archived agents remain in historical totals.
- **Tag** uses current membership, even for past usage. An agent can contribute to multiple tag lines. The total counts each agent once. **Other** combines the remaining groups; for tags, an agent counts only once within Other.
- **Model** groups recorded token, call, error, fallback and list-price cost series. Machine graphs show totals. Running machines, app memory, swap and quota are system-wide, not attributed to the selected agents.

Machine graphs sum per-machine bucket averages. One busy machine means one fully utilized machine. Counter graphs show the bucket amount as a rate; the heading shows the amount across the whole displayed interval. Time labels use the browser's time zone. Whole buckets can extend past the requested bounds; the open bucket uses elapsed time for its rate.

A gap means no numeric value. An explicit zero is a reading. Partial totals show how many calls reported the field. Recorded legacy amounts remain in totals with unknown coverage. A backlog or provisional reading can change the latest values. Quota appears only when a connection and window have readings. See [Metrics history](metrics.md) for retention and collection limits.

On an agent page, hover, focus or tap a machine fact to inspect the last hour. The graphs refresh every 10 seconds. A stopped machine keeps its history without filling gaps. The link below the graph opens Monitoring for that agent.
