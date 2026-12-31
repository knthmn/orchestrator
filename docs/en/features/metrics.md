---
title: Metrics history
description: "Recorded machine and token metrics, retention, missing data and restart behavior. Read when interpreting historical usage."
---

# Metrics history

The server records machine, model-result and plan quota metrics in PostgreSQL. Collection does not start agent machines. [Monitoring](monitoring.md) graphs the machine and model-result history and, on **Plans**, past plan quota windows.

## Measurements

- Every 10 seconds: each running machine's used memory and CPU, the server container's memory, host swap used, running machine count and working desk count.
- Machine values reuse the runner's live samples. Values older than 15 seconds and missing or stopped-machine readings are skipped, not recorded as zero. CPU measures the busy share across the machine's CPUs, not host CPU use or a single core.
- Container memory requires a readable Linux cgroup v2. Host swap is `SwapTotal - SwapFree` from the server's `/proc/meminfo`, not an active swapping rate. Unavailable sources leave gaps.
- Each persisted assistant result contributes separate input, output, cache-read and cache-write token values, recorded list-price cost, result count and model-error count. These are not completed desk turns. Unrecorded provider retries and compaction summary requests are not included.
- Usage belongs to the owning agent and, where available, child conversation name, recorded model and connection. Model aliases are preserved; the server does not infer the concrete historical model from a connection's present settings. Recorded list-price cost is not a subscription charge or quota measurement.

- Plan quota records the fraction used from each new provider observation, per connection and window. Reopening Settings or reading cached quota does not add samples. There is no backfill from the latest value. See [Plan quota](../setup/models.md#plan-quota).

## Retention

Each observation updates every applicable resolution immediately. Older data does not wait for a roll-up job.

| Resolution | Retention |
| ---------- | --------- |
| 10 seconds | 1 hour    |
| 1 minute   | 1 day     |
| 10 minutes | 30 days   |
| 1 hour     | 365 days  |

Cleanup runs hourly in bounded batches. Expired rows can remain until cleanup catches up. Archiving an agent does not erase its retained metrics.

Queries use the finest retained resolution that covers the range, optionally combining it into a coarser step. Whole edge buckets can expand the requested range; returned effective bounds identify that expansion. The last bucket can be incomplete. Do not infer precise token totals for an arbitrary slice inside an aggregate bucket.

Gauge averages weight samples within each series. Summing across agents adds their per-series averages, rather than pooling agents with different sample counts. Counter values are summed amounts; counter rates divide those amounts by the applicable bucket duration.

## Missing values and freshness

A reported zero differs from a missing field. Token and cost values carry counts of reported, missing and unknown-coverage fields. Some provider adapters normalize absent fields to zero before saving results, so their stored amounts have unknown original coverage. These values are not evidence that the provider explicitly reported zero.

Queries return gaps as null, alongside queue backlog, the age of the oldest pending result and provisional-buffer status. A partial total with missing coverage is not a complete total. Source labels identify recorded values, not guessed ownership or model identity.

## Restart and recovery

Gauge samples are held in memory until a flush, normally every 10 seconds. Buffered values can appear in local live reads before commit. A crash can lose them. During a database outage, the buffer keeps at most one minute of samples; older drops are counted. Retried writes use stable sample keys and do not add the same sample twice.

Each model result is queued in the transaction that saves its desk entry, so both are stored or neither is. The queue survives restart, and stable identities prevent duplicate counting. Results outside retention, with a future timestamp or without a usable one are skipped, not assigned today's date. The server does not scan saved desk history, so skipped results stay missing. Pending sources indicate that queued results are still being processed.

No prompts, answers, tool payloads or error text are copied into metrics storage. This feature adds no transcript access or model/compaction controls.
