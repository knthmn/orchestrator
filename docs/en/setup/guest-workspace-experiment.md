---
title: Guest workspace experiment
description: "Deploy, verify and pause the Linux testing experiment for guest-local agent workspaces. Plan an offline migration only after export and rollback tooling exists."
order: 3
---

> This document was AI generated, information in it should be verified.

# Guest workspace rollout runbook

Roll out to new agents only. Pass acceptance checks in isolation before enrollment, then repeat them on the first canary before expansion. Do not enable enrollment until the recovery and rollback checks below pass.

## Storage and enrollment

- `EXPERIMENTAL_GUEST_WORKSPACE_FOR_NEW_AGENTS` defaults to `false` and controls ordinary new-agent enrollment only.
- Persist each decision in `agent.experimental_guest_workspace`, boolean `NOT NULL DEFAULT false`.
- Existing agents and the seeded lead stay host-backed. Do not backfill enrollment.
- Enrolled agents keep `/work` as their working directory, stored on the guest root disk. Legacy `/work` stays host-backed; other mounts are unchanged.
- Initial enrollment copies no existing workspace. Reject unexpected pre-existing owner storage rather than merging it.
- Disabling enrollment affects future creates only; enrolled agents retain their mode and guest data.
- Block both retain-work and full-reset requests for enrolled agents until verified export/restore exists, including UI and agent-tool requests.
- Host-only attachment reads from enrolled guest `/work` must return unsupported, never a stale host copy. `/attachments` remains available.
- Experimental root recovery applies only to opted-in agents. Never change the database mode without validating actual storage and completing an offline switch.

## Fence before enrollment or interrupted-state recovery

1. Suspend admission, stop the old application/container, and verify that the old container is fully dead and removed, with all QEMU and disk-helper writers gone.
2. Configure one replacement Linux container with a private PID namespace, exclusive persistent `DATA_DIR`, no external disk writers and no rolling overlap or second replica.
3. Set `MACHINE_ROOT_RECOVERY_FENCED_GENERATION=<unique UUID>` in its startup configuration before launch or enrollment. A UUID asserts the verified fence; it does not establish one.
4. Keep that generation unchanged for the container's lifetime. Never rotate it in a still-live or shared PID namespace to bypass a refusal.

Record the previous container ID, confirmation of its removal, the replacement's private PID setting and exclusive data mount, and the operator who checked them. Check host-side open files for the affected machine disks and recovery stages, and stop any external writer through its owner before continuing. Experimental startup rejects an existing `machines/server.pid` even when that PID is not alive in the replacement. If the lock survives a crash, remove it only after verifying exclusive ownership at the host and proving the previous server and its writers are gone.

- A same-environment app/container restart blocks workspace startup after interrupted state: the same or missing generation cannot authorize automatic crash recovery on that lifecycle.
- Missing, invalid or unverifiable expected active state must fail closed. If a crash left an active disk without a valid receipt, the safety check can block all machine starts, including host-backed ones. Preserve the files for inspection. A fresh agent with no prior active operation is not a recovery case.
- Preserve the last good checkpoint and interrupted-state evidence for explicit operator restore; do not silently boot an older checkpoint, clear receipts or reset storage.

## Deploy application and schema

1. Build the compatible application with repository-pinned tooling; pass checks and relevant tests. Keep enrollment `false`.
2. Rehearse `drizzle-kit push` on an isolated database copy, without `--force`. Verify the additive column, default and non-null constraint; existing rows and seeded lead must remain `false`.
3. Review schema lock/time requirements and obtain shared-database approval. Do not add an enrollment backfill or another migration mechanism.
4. In a maintenance window, pause creation/work, gracefully save machines, and take a consistent database plus machine-artifact backup. Record release/schema and owner/image identities.
5. Establish the container fence above, apply the rehearsed schema, then launch the compatible replacement with enrollment `false` and its fenced generation present.
6. Verify application readiness, legacy storage placement, lead mode, disabled-create behavior and unchanged mounts before reopening admission.
7. After preflight approval, enable a bounded new-agent creation window through coordinated startup configuration. Any replacement must follow the fencing procedure; the flag is not an assumed live toggle.
8. Confirm every canary's persisted `true` mode and actual guest-local `/work` before assigning work. Record canary IDs, release, container/generation and image identity.

- Do not automatically rebuild guest images or prune images/backing files during rollout or restore.
- A database dump alone does not protect guest `/work`. Verify backup coverage for disks, backing images and database mode together; a same-storage checkpoint is not an independent backup.
- Restore checkpoints to the expected owner paths, with the recorded backing-image path matching the available image and its verified build/content identity. Preserve this path relationship in backups.

## Acceptance before expansion

- [ ] Every regular creation path follows the enrollment gate; missing/invalid generation refuses enrollment. The seeded lead remains host-backed even when enrollment is enabled.
- [ ] Disabled enrollment leaves existing canaries guest-backed across graceful restart; legacy agents retain host-backed `/work` and their reset behavior.
- [ ] Both enrolled reset variants are refused server-side. Archiving or another operation cannot bypass storage protection.
- [ ] Tools use the selected workspace; guest `/work` host-only attachment reads are unsupported, while `/attachments` and other mounts work.
- [ ] A verified fenced replacement recovers valid opted-in state. Unauthorized recovery, missing/invalid active state and unconfirmed writers refuse startup without altering the last good checkpoint.
- [ ] Interrupted checkpoint/recovery publication, permission failures and repeated recovery preserve ownership and evidence, including disk-helper cases.
- [ ] Checkpoint plus backing-image restore has been rehearsed. Disk capacity, checkpoint latency and backup coverage meet the canary's requirements.
- [ ] Deployment automation blocks incompatible application rollback and independent database rollback once guest workspaces exist.
- [ ] Representative canary and host-backed control workloads pass, including setup/checkpoint costs. HTTP health alone is insufficient.
- Without export/import, use only canaries whose no-reset/no-conversion limit is accepted. Do not assign irreplaceable work before its backup and recovery requirements are met.

## Pause, restore and application rollback

- Pause creation immediately if needed; arrange a safe configuration restart/replacement with enrollment `false`. Leave enrolled modes and authoritative guest disks intact.
- Prefer a compatible forward fix or mode-aware prior release. Keep an owner unavailable when recovery cannot be validated.
- An older, mode-unaware binary is eligible only after verifying that no enrolled records or authoritative guest workspaces remain. Otherwise block its automatic deployment.
- Do not restore only an older database or drop the mode column while guest data survives. Reconcile owner IDs, modes and corresponding disk/image generations at the declared recovery point.
- Explicit checkpoint restore requires owner maintenance exclusion, a verified fence, preserved evidence and acceptance of the recovery point/data loss. Validate the restored storage before admission.
- Do not use a stale host directory as rollback or flip the boolean to bypass a failure. Guest-to-host conversion requires the offline process below.

## Later existing-agent migration: offline dry run

This process is not enabled by the first rollout. Require validated export/import and restart-reconciliation tooling before either conversion direction.

1. Select one agent and verify logical owner, persisted mode, canonical source, actual `/work` filesystem and checkpoint/backing identities. Reject mismatches or conflicting destination contents.
2. Block all owner activity, including subagents, integrations, schedules, startup and reset. Establish writer quiescence and the required fence; export from a consistent stopped snapshot, not a live disk.
3. Retain the source unchanged. Create an owner-bound manifest with operation/source generations, image identity, counts, sizes and hashes, including ignored/untracked files and repository metadata.
4. Preserve names, modes/executable bits, links, timestamps and declared UID/GID mapping. Report unsupported ACLs, xattrs, sparse semantics or special files; never discard them silently.
5. Import into an isolated destination copy using traversal-safe extraction. Verify ownership, content hashes, metadata, capacity and actual `/work` placement; do not silently merge a hidden guest directory or stale host tree.
6. Produce a validation report and restore artifacts. Dry run changes no database mode or authoritative path and deletes no source/backup. Obtain approval for apply.

## Offline apply or guest-to-host rollback

1. Recheck maintenance exclusion, writer quiescence and source generation; repeat dry run if anything changed. Start a durable owner-bound operation journal.
2. Import into a new destination, validate the manifest, then flush/checkpoint and fsync artifacts and publication directories. Keep the destination detached; retain the original source and restore artifact.
3. Stage publication and backing metadata. Only after actual destination validation may the controlled tool update the database mode, checking the expected prior mode/generation in its transaction.
4. Filesystem publication and database commit are separate resources. Journal every phase; reconcile completion or undo before any owner boot. Ambiguity keeps the owner unavailable.
5. Boot the selected destination and verify ownership, content, `/work` storage and other mounts before releasing admission. Retain the source through acceptance and a restore rehearsal; cleanup needs separate approval.

- Before admission, undo only to the validated source through the journal. After destination writes, export those newer writes before rollback; the old snapshot is no longer current.
- Guest-to-host rollback requires a fresh host destination and verified offline guest export. Clear enrollment only as part of that validated switch, never through a standalone SQL bit flip.
