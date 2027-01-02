---
title: Agent machines
description: "Each agent's Linux micro-VM: image, folders, lifecycle, network, memory and the machines.json settings for mounts and services. Read before installing software, using mounts or reaching host services."
order: 4
---

# Agent machines

Each agent runs its `read`, `write`, `edit` and `bash` tools in its own Debian 13 machine, a [Gondolin](https://github.com/earendil-works/gondolin) micro-VM that the server starts. The agent loop and model credentials stay in the server.

## Prerequisites

Besides the [README prerequisites](https://github.com/knthmn/orchestrator/blob/dev/README.md#prerequisites):

- QEMU: `brew install qemu` on macOS, `qemu-system` and `qemu-utils` on Linux.
- Hardware acceleration: HVF on macOS, `/dev/kvm` on Linux.
- Perl, which starts QEMU in its own process group. macOS and most Linux systems include it.
- Docker, to build the image.

## Image

Build the image once, and again after its Dockerfile changes:

```sh
cd packages/web
vp run machine:build
```

- The build uses `$DATA_DIR/machine/Dockerfile` if it exists, with `$DATA_DIR/machine/` as the build context. Otherwise it uses the repository's Dockerfile. The first output line names the Dockerfile used.
- A relative `DATA_DIR`, such as `data` in development, is relative to `packages/web`.
- To change the installed software, for example to add `gh`, copy the repository's Dockerfile, edit the copy and build again. In development, from `packages/web`:

  ```sh
  mkdir -p data/machine
  cp machine/Dockerfile data/machine/
  ```

- Keep the Debian base and the shell tools of the repository's Dockerfile. The server runs `/bin/sh`, `chmod`, `grep`, `hostname` and `mkdir` to set up each machine, and `mkfs.ext4`, `resize2fs`, `mount` and `awk` for its [work disk](#work-disk), and the agents' tools need them.
- Every file in `$DATA_DIR/machine/` is in the build context and can end up in the image. Keep credentials out of that folder.
- The copy does not follow changes to the repository's Dockerfile. Merge them by hand.
- Changes in `$DATA_DIR/machine/` take effect only after the next build.
- To return to the repository's image, delete or rename `$DATA_DIR/machine/Dockerfile` and build again.
- A new image applies only to machines without a saved disk. A saved disk keeps the image it was made from. To move an agent to the new image, reset its machine (see [Reset](#reset)). This removes everything the agent installed outside `/work`.
- If the image of a saved disk was deleted, the server renames the disk to `root.qcow2.orphaned` and starts the machine from the current image.

## Folders

| Path in the VM      | On the host                                    | Notes                                                                            |
| ------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------- |
| `/`                 | `$DATA_DIR/machines/owners/<agent>/root.qcow2` | The agent's copy-on-write disk. The agent is root and can install software       |
| `/work`             | `$DATA_DIR/machines/owners/<agent>/work.img`   | The agent's work folder and working directory, on its [work disk](#work-disk)    |
| `/attachments`      | `$DATA_DIR/attachments/`                       | Files users attached in the chat, read-only (see [Attachments](attachments.md))  |
| `/docs`             | `$DATA_DIR/docs/`                              | These docs, read-only                                                            |
| `/skills`           | `$DATA_DIR/skills/<scope id>/`                 | Skills of the agent's scope, writable (see [Skills](skills.md))                  |
| `/opt/integrations` | `$DATA_DIR/integrations/mount/`                | Integration clients, read-only (see [Integration clients](#integration-clients)) |
| mounts              | Folders listed in `machines.json`              | Read-only or read-write                                                          |

Files anywhere in the VM, including `/tmp` and `/root`, survive stops and restarts. Running processes end when the machine stops. A crash can lose recent changes (see Crashes below).

## Integration clients

The integration command tools run pinned clients from `/opt/integrations/bin`, not from the image: `gh` for [`github_gh`](github.md#running-gh-and-git), `glab` for [`gitlab_glab`](gitlab.md#running-glab-and-git) and `ntn` for [`notion_command`](notion.md#command-access). Images need none of them.

- Each integration in the repository pins its client: a version, and for arm64 and x64 a download URL and SHA-256. The current pins are `gh` 2.108.0, `glab` 1.140.0 and `ntn` 0.23.38.
- The server downloads the clients for its own architecture in the background at start, checks the SHA-256, extracts only the named file and accepts it only as a static executable of that architecture. It stores each client once under `$DATA_DIR/integrations/store/<arch>/<sha256>/`. Machines never download clients.
- A client that is not stored yet is downloaded on the first command that needs it. If the download or a check fails, the command fails with the reason, nothing is mounted, and the server tries again on a call a minute later or more.
- Every machine sees every stored client, read-only. Access to a provider still needs a command grant.
- The server keeps each client's verified SHA-256 and checks the stored file against it at start. A changed file is downloaded again.
- A new pin applies at the next server start and is visible in running machines once stored. A newly stored client replaces the whole folder at once, so a running command never sees a partial set. At start the server deletes stored clients that no pin names.
- Only single static executables can be pinned. Put tools that need a runtime in a custom image.
- `/opt/integrations/bin` is on the `PATH` of the command tools only, not of the agent's `bash`. A copy of a client in the image, such as `/usr/bin/gh`, stays as it is.

## Work disk

Each agent keeps `/work` on a disk of its own, separate from the root disk:

- The disk is `$DATA_DIR/machines/owners/<agent>/work.img`, a sparse raw ext4 file of `workDiskSize`. It uses host space only for the files in it: deleting files in `/work` frees the space on the host. Its file system is formatted at the agent's first tool call.
- The server writes `/work` in place, so it is not part of the saved root disk. It survives stops, crashes of the VM and the server, and a reset of the root disk.
- Raising `workDiskSize` grows the disk and its file system at the next start. A lower size does not shrink it.
- The server never mounts `work.img` on the host. The guest controls the ext4 data, so do not mount, `fsck` or `e2fsck` the file on the host, even read-only or on a copy. To get files out, read `/work` inside the agent's machine. If the machine cannot run, stop it, make a sparse copy with `cp --sparse=always work.img copy.img`, and mount only the copy in a disposable VM with no network, mounts or secrets besides the copy and an output folder.
- If the disk is missing or cannot be mounted, the machine does not start and tool calls fail with the reason. The server never formats an existing disk, and never starts a saved machine on a new empty one: restore `work.img`, or reset with `/work`.
- QEMU locks the file, so a second VM cannot open it while the machine runs.

## Reset

- **Reset machine**, in the agent page's action menu, stops the machine and deletes `root.qcow2` and `root.qcow2.orphaned`. The next tool call starts from the current image.
- **Also delete /work**, off by default, deletes the work disk too. Without it, `/work` stays unchanged.
- Chat history and attachments stay, since they live outside the machine folder. Archived agents can be reset and stay archived. Resetting an archived agent with `/work` frees its disk space; if it is revived later, it starts with an empty `/work`.
- Reset is refused while the agent or one of its subagents works, a tool call runs, the machine is starting or another reset runs. Try again when the agent is idle.
- An agent that manages its scope resets machines of agents in its scope with `reset_machine` (`delete_work` for `/work`). It cannot reset its own machine.
- A reset does not save the root disk. It finishes or fails within 30 seconds. If it fails, the message names the reason, the saved disk and `/work` stay, and you can try again.
- Nothing is reset or deleted automatically. Archiving keeps the machine folder.

## Behavior

- **Lifecycle:** a machine starts when a tool first needs it and a [slot](#machine-slots) is available. It saves its disk and stops after `idleStopMinutes` without a tool call, and when the server stops on `SIGINT`, `SIGTERM` or `SIGHUP`.
- **Server stop:** running tool calls get 10 seconds to end, then all machines save in parallel within another 60 seconds. The log names each agent whose machine was not saved. Give the container a stop timeout above 75 seconds, such as `stop_grace_period: 90s` in Docker Compose; Docker's default of 10 seconds loses changes outside `/work`.
- **Crashes:**
  - If a machine's VM crashes, for example when memory runs out, the running command fails at once with the reason, the server saves the disk as on a stop, and the next tool call starts the machine from it. Running processes end, and changes from up to the last 30 seconds can be lost, since the server syncs the VM's disk every 30 seconds. The root disk has no journal, so a crash while files are being written can also damage files outside `/work`. If the machine then misbehaves, reset it. If no command was running, the next command's result includes the reason.
  - If a VM does not respond, a stop waits 30 seconds for it to write its files, then ends it and saves the disk. A save takes at most 2 minutes. If it fails, the machine returns to its last saved disk, `/work` keeps its changes, and the next command's result says so.
  - A machine never starts while its old VM still runs. Until that VM exits, tool calls and resets fail with this reason; try again later.
  - If the server itself crashes, changes outside `/work` since the last stop are lost.
  - Mounts are host folders and keep every change.
  - The [work disk](#work-disk) survives both crashes. Its file system replays its journal at the next start; as on the root disk, changes from up to the last 30 seconds that no program synced can be lost.
- **One server:** only one server process at a time can run the machines of a `DATA_DIR`.
- **Network:** the VM reaches HTTP and HTTPS on public addresses. Loopback, private and link-local addresses are blocked, so the VM cannot reach host services except those listed in `services`. Other TCP protocols, such as SSH, and UDP other than DNS do not work.
- **Git:** the agent can clone public repositories over HTTPS. For an authorized GitHub or GitLab connection, use [`github_git`](github.md#running-gh-and-git) or [`gitlab_git`](gitlab.md#running-glab-and-git) with the checkout directory and matching HTTPS remote. Its credential helper lasts one invocation and supplies a [placeholder](integrations.md#placeholders), not the token; ordinary `bash` commands do not inherit it. A mounted checkout also works without a command grant.
- **Memory:** the server sets `vm.overcommit_memory=1` at each start, so the kernel allows reservations larger than the VM's memory. Some tools reserve more than they use; oxlint with JS plugins reserves about 6 GiB per thread. If processes use more memory than the VM has, the kernel kills a process, which can be any process in the VM. The VM has no swap.
- **Host memory:** a VM returns memory that its processes free to the host. 40 seconds after a machine's last tool call ends, the server also drops the VM's file cache, so the next build reads its files from disk again. A running machine uses the host memory its processes need, up to `memory`. If memory runs out, in the container's limit or on the host, the kernel kills VMs before the server, usually the largest first.
- **Usage:** every 5 seconds the server reads `/proc/meminfo` and `/proc/stat` in each running machine. Used memory is `MemTotal` minus `MemAvailable`. CPU is the busy share of all the machine's CPUs since the previous reading, so it shows from the second reading on. Reading does not count as activity and never delays the idle stop. The numbers stay in server memory, and a stopped machine has none. The Agents page shows them.
- **Socket paths:** on Linux, VM sockets go to `$DATA_DIR/machines/tmp`, so `DATA_DIR` can be at most 56 bytes long. The server sets `TMPDIR` to that folder.

## Machine slots

- An agent and its subagents share one machine slot. Calls that need to start a machine, including commands and uploads that read guest files, queue in arrival order across scopes. Each waiting machine keeps one place until its last caller leaves. Model requests, messages and server-only tools do not queue.
- Check the Agents table, the desk's Details panel or `machine_state` in `list_agents`. **Queued** means the machine is waiting for a slot. **Saving** means the server is saving its disk and stopping it. Neither state means the call failed.
- When the queue needs room, the server saves and stops one eligible machine at a time, starting with the one whose last tool call ended earliest. The machine must have been ready for at least 30 seconds, with no active tool calls. The agent and all its subagents must have finished their turns. Files survive a stop, but background processes end. The normal `idleStopMinutes` rule still applies.
- If another machine runs, a start also waits until `minFreeMemoryToStart` is free: what is left of the container's memory limit, or else the host's available memory. The server stops idle machines by the same rule to free memory.
- Queueing and startup share a 120-second limit, or less if the call has an earlier deadline. A call that expires or is cancelled will not run later. **Stop** cancels the desk's waits but not its subagents' waits. Archiving cancels both. If all slots stay busy, message another agent to arrange a handoff and retry after it and its subagents finish their turns.

## Settings

Optional settings go in `$DATA_DIR/machines.json`, read at each machine start: a running machine gets changes when it next starts. The defaults:

```json
{
  "memory": "2G",
  "cpus": 2,
  "diskSize": "16G",
  "workDiskSize": "32G",
  "maxRunningMachines": 6,
  "maxConcurrentStarts": 1,
  "minFreeMemoryToStart": "1G",
  "idleStopMinutes": 5,
  "allowSoftwareEmulation": false,
  "mounts": [],
  "services": {}
}
```

- `maxRunningMachines` counts machines from the start of boot through idle time, saving and exit. This is not a memory reservation. Simultaneous memory spikes can still exhaust the host.
- `maxConcurrentStarts` limits how many of those machines can start at once. Both limits must be positive integers. The server checks them before each start. Lowering a limit does not interrupt running machines.
- `minFreeMemoryToStart` is the free memory that a start needs while another machine runs. It lowers the risk of running out of memory, but running machines can still grow.
- Each running machine uses up to `memory` of the host's memory, and gives back what its processes free.
- `workDiskSize` is the size of each agent's [work disk](#work-disk).
- `allowSoftwareEmulation: true` runs without hardware acceleration, about ten times slower.
- An invalid file, such as one with unknown keys or a missing host folder, stops machines from starting. Tool calls then fail with the reason. Running machines keep running.

### Mounts

`mounts` lists host folders to mount in every agent's machine: `{ "hostPath": "/home/me/app", "guestPath": "/repos/app", "readOnly": false }`.

- `readOnly` defaults to `false`.
- `guestPath` is absolute. It cannot be `/`, `/work`, `/attachments`, `/docs`, `/skills`, `/opt/integrations`, or a system folder such as `/etc`, `/root`, `/tmp` or `/usr`.
- `hostPath` must be an existing folder outside `DATA_DIR` and must not contain it.
- To let an agent work on a private repository, mount a checkout read-write. The agent edits and commits in it, and you fetch and push on the host, so no git credential enters the VM.

**Warning:** the agent can change any file in a read-write mount, including `.git` hooks and config, `.envrc` and build scripts, which host tools run. Do not open, build or run git in the mount on the host. Fetch from it into your own clone (`git fetch /path/to/checkout <branch>`) and work and push there.

### Services

`services` maps a guest host name and port to a host address and port, so commands in every machine reach services on the host.

- The VM reaches only the listed name and port pairs, over any TCP protocol.
- Every machine reaches every mapped service. Map only services with development data, and give each agent its own databases.
- Example for the [development services](https://github.com/knthmn/orchestrator/blob/dev/development/docker-compose.yaml): `{ "postgres:5432": "127.0.0.1:5432", "mailpit:8025": "127.0.0.1:8025", "mailpit:1025": "127.0.0.1:1025" }`.
- To run this repository's tests in the VM against them, set `TEST_MAILPIT_URL=http://mailpit:8025` and set `TEST_DATABASE_URL` to the `DATABASE_URL` of `packages/web/.env.development`, with host `postgres` and a database of the agent's own, such as `alice_test` (lowercase letters, digits and underscores).
