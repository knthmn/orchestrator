# Agent Orchestrator

A web application built on TanStack Start, with PostgreSQL, email one-time-code sign-in, and Lingui internationalisation.

## Packages

| Package                                 | Description                 |
| --------------------------------------- | --------------------------- |
| [@agent-orchestrator/web](packages/web) | Web application — port 3000 |

## Setup

### Prerequisites

- [Vite+](https://viteplus.dev/guide/) (`vp`), which manages the Node.js version in `.node-version` and the pnpm version in `package.json`
- [Docker](https://www.docker.com/)
- [Bearer](https://docs.bearer.com/guides/installation/) (optional, for local security scanning)

### Getting started

1. Clone the repository

2. Install dependencies

   ```sh
   vp install
   ```

3. Optionally start the bundled development services (PostgreSQL, Mailpit)

   ```sh
   vp run dev-containers
   ```

   See the [Docker Compose reference file](development/docker-compose.yaml) for the full list of services and default ports. The default port bindings match the package `.env.development` file. You can run these bundled services or provide compatible local containers yourself.

4. Push the database schema

   ```sh
   cd packages/web

   # Load the local development environment
   vpx @dotenvx/dotenvx run -f .env.development -- vp exec drizzle-kit push

   # Or provide a database URL directly
   DATABASE_URL=$(./get-some-database-url) vp exec drizzle-kit push
   ```

5. Start the application from `packages/web`

   ```sh
   vp dev
   ```

The application can be accessed on <http://localhost:3000/>. Emails are sent to the Mailpit web interface on <http://localhost:8025/> with the default docker compose setup.

### Environment

`packages/web/.env.development` is committed so a new checkout runs without reconstructing its environment. It contains local-only defaults and must never hold production values or credentials for shared infrastructure.

The server validates its environment at startup (`packages/web/src/env.ts` and `packages/web/src/shared-env.ts`):

| Variable                 | Required      | Description                                                                                                                         |
| ------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_ORIGIN`            | Yes           | Public origin of the application, read at build time                                                                                |
| `DATABASE_URL`           | Yes           | PostgreSQL connection URL                                                                                                           |
| `DATA_DIR`               | Yes           | Folder for server data, such as Claude Code config folders, agent machines and chat attachments. `data` in development              |
| `CLAUDE_PATH`            | No            | Path of the Claude Code `claude` program. `claude` from `PATH` by default                                                           |
| `EMAIL_CONNECTION_URL`   | Yes           | `smtp://` or `smtps://` URL, or `ses://<region>` for Amazon SES                                                                     |
| `SYSTEM_EMAIL_FROM`      | Yes           | Sender address, either `no-reply@example.com` or `Name <no-reply@example.com>`                                                      |
| `AUTH_SECRET`            | Yes           | Better Auth secret, at least 32 characters. Also encrypts stored model credentials                                                  |
| `SECRETS_ENCRYPTION_KEY` | Yes           | Base64 of 32 random bytes, for example `openssl rand -base64 32`. Encrypts agent secrets. If it is lost, the stored values are lost |
| `TRUSTED_PROXIES`        | In production | Comma-separated IPs or CIDRs of reverse proxies whose client IP headers are trusted                                                 |
| `AUTH_RATE_LIMIT`        | No            | Set to `false` to turn off auth rate limiting. Only test suites should do this                                                      |
| `AUTH_DISABLE_SIGN_UP`   | No            | `true` by default: only existing users can sign in. Set to `false` to let any email address create an account (see Sign-up)         |
| `LOG_LEVEL`              | No            | Pino log level, `info` by default                                                                                                   |

### Sign-up

Every signed-in user has full access: agents, secrets, model connections, integrations and agent machines. For that reason sign-up is off by default. A sign-in code is sent only to the email address of an existing user; other addresses get the same response, but no email. `.env.development` and the test suites turn sign-up on.

To add a user, such as the first one on a new server, start the server with `AUTH_DISABLE_SIGN_UP=false`, sign in with the new address, then restart it without the variable.

### Model providers

Agents use the connections in Settings > Model providers (`/settings/models`). Each connection has its own name, credentials, and model catalog. Multiple accounts of the same supplier can coexist.

| Supplier                   | Authentication                                                          |
| -------------------------- | ----------------------------------------------------------------------- |
| Anthropic subscription     | Claude subscription OAuth through Claude Code                           |
| Anthropic API              | API key, billed separately from the Claude subscription                 |
| Google Gemini API          | API key, billed separately from Gemini subscriptions                    |
| OpenAI                     | Sign in with ChatGPT                                                    |
| GitHub Copilot             | Device authorization                                                    |
| Kimi Code                  | Device authorization or coding-plan API key                             |
| MiniMax                    | Coding-plan API key; global and China variants                          |
| Z.ai Coding                | Coding-plan API key; global and China variants                          |
| Qwen Token Plan            | Plan API key; international individual/existing-plan and China variants |
| OpenCode Go                | Plan API key                                                            |
| Xiaomi MiMo Token Plan     | Plan API key; China, Amsterdam, and Singapore variants                  |
| OpenAI-compatible endpoint | Optional API key, custom URL and model definitions                      |

Named suppliers use pi-ai's model catalogs. Use the plan and region that match the key; a valid API key does not guarantee subscription billing or access to every listed model. Tests can consume provider quota or incur API charges. A replacement key for an existing Kimi connection is tested before it is saved; if the test fails, the existing credentials stay unchanged. Gemini subscriptions and legacy OpenAI Codex login are not supported.

Credentials are stored encrypted in PostgreSQL with a key derived from `AUTH_SECRET`. After `AUTH_SECRET` changes, sign in again or re-enter each key. Provider environment variables such as `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` are ignored. Credentials and model execution stay on the server, not in agent machines.

ChatGPT sign-in uses a loopback callback on server port 1455. For a remote server or container, complete sign-in in your browser and paste the full final redirect URL into Settings, even if the browser cannot load that address. Do not paste only the authorization code. Only one ChatGPT sign-in can run at a time on a server; an occupied callback port must be freed before retrying. Its stable installation UUID is stored in `$DATA_DIR/model-provider-device-id`; preserve this file across restarts. Copilot and Kimi display a user code and verification link while the server waits for authorization. Copilot also accepts an optional GitHub Enterprise domain.

#### Anthropic subscriptions

Only Anthropic subscription connections send requests through the Claude Code CLI (`claude -p`), using code adapted from [pi-claude-code](https://github.com/earendil-works/pi-claude-code) (see `packages/web/src/server/vendor/pi-claude-code/UPSTREAM.md`). Native Anthropic API-key connections do not require Claude Code. Install Claude Code on the server, for example with `brew install --cask claude-code` or `npm install -g @anthropic-ai/claude-code`, or set `CLAUDE_PATH`. Settings warns when the server cannot find it.

- The sign-in stays in Settings. Each request runs `claude` with the access token of its connection in `CLAUDE_CODE_OAUTH_TOKEN` and the connection's own config folder, `$DATA_DIR/claude/<connection id>`. `claude auth login` and `~/.claude` are not used.
- `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables from the server environment, so server secrets do not reach it.
- Claude Code runs no tools. The agent's tools are listed to the model, and each tool call returns to the agent.
- `claude` runs in an empty folder, `$DATA_DIR/claude/<connection id>/workspace`. Claude Code adds an environment description (working directory, git state, platform, shell) to each request; the server removes it before the request reaches Anthropic. Claude Code still adds its billing header, an identity line, the model name and the date.
- A turn that Claude Code bills to usage credits instead of the plan fails with an error.

General endpoint header, routing, payload, and model-discovery customization is separate planned work, not part of these supplier connections.

### Model tiers

Agents ask for a tier, not a model. Under Model tiers on the same Settings page, choose the model of the `small`, `medium` and `large` tier: a connection, one of its models, and a thinking level.

- `medium` is required: once set, it cannot be cleared. `small` and `large` can be cleared.
- A tier without a model, or with a model that its endpoint no longer lists, cannot answer: its requests end in an error. An empty `small` or `large` tier does not use `medium`, and no tier has a fallback model.
- Removing a connection removes it from every tier that uses it.
- A change applies from the next model request, also in running sessions.

Server code gets the models from `cradle.modelTiers.models()` and asks for a tier with `tierModel("medium")`, which is the model reference `{ provider: "tier", modelId: "medium" }`. Assistant messages record the real connection and model that answered.

### Agent machines

Each agent runs its `read`, `write`, `edit` and `bash` tools in its own Debian 13 machine: a [Gondolin](https://github.com/earendil-works/gondolin) micro-VM that the server starts. The agent loop and model credentials stay in the server.

Prerequisites, in addition to the ones above:

- QEMU (`brew install qemu` on macOS, `qemu-system` and `qemu-utils` on Linux).
- Hardware acceleration: HVF on macOS, `/dev/kvm` on Linux.
- Perl, which starts QEMU in its own process group. macOS and most Linux systems have it.
- Docker, to build the image.

Build the image once, and again after its Dockerfile changes:

```sh
cd packages/web
vp run machine:build
```

The build uses `$DATA_DIR/machine/Dockerfile` when that file exists, with `$DATA_DIR/machine/` as the Docker build context. Otherwise it uses the repository's Dockerfile in `packages/web/machine`. The first line of its output names the Dockerfile it uses. A relative `DATA_DIR`, such as `data` in development, is relative to `packages/web`. To change what agents have installed, for example to add `gh`, start from a copy of the repository's Dockerfile. In development, from `packages/web`:

```sh
mkdir -p data/machine
cp machine/Dockerfile data/machine/
```

Edit the copy, then build again.

- Keep the Debian base and the shell tools of the repository's Dockerfile. The server sets up each machine with `/bin/sh`, `chmod`, `grep`, `hostname` and `mkdir`, and the agents' tools need them too.
- Every file in `$DATA_DIR/machine/` is in the build context and can end up in the image. Keep credentials out of that folder.
- The copy does not follow changes to the repository's Dockerfile. Compare and merge them by hand.
- To return to the repository's image, delete or rename `$DATA_DIR/machine/Dockerfile` and build again.
- The server does not read `$DATA_DIR/machine/`. A change takes effect only after the next build, and only for machines without a saved disk (see Images below).

What the agent sees:

| Path in the VM | On the host                                    | Notes                                                                          |
| -------------- | ---------------------------------------------- | ------------------------------------------------------------------------------ |
| `/`            | `$DATA_DIR/machines/owners/<agent>/root.qcow2` | The agent's own copy-on-write disk. The agent is root and can install software |
| `/work`        | `$DATA_DIR/machines/owners/<agent>/work/`      | The agent's work folder and working directory                                  |
| `/attachments` | `$DATA_DIR/attachments/`                       | Files that users attached in the chat, read-only (see Attachments)             |
| mounts         | Folders listed in `machines.json`              | Read-only or read-write                                                        |

Files anywhere in the VM, including `/tmp` and `/root`, survive stops and restarts. Running processes end when the machine stops.

- **Lifecycle:** a machine starts on the first tool call. It saves its disk and stops after `idleStopMinutes` without a tool call, and when the server stops on `SIGINT`, `SIGTERM` or `SIGHUP`. The disk is saved only then: if the server or the VM crashes, changes to `/` since the last stop are lost. `/work` and mounts are host folders and keep every change. One server process at a time can run the machines of a `DATA_DIR`.
- **Network:** the VM reaches HTTP and HTTPS on public addresses. Gondolin blocks loopback, private and link-local addresses, so the VM cannot reach the host's services, except the ones listed in `services`. Other TCP protocols, such as SSH, and UDP other than DNS do not work. The agent can clone public repositories over HTTPS. For private repositories, it needs a token granted as a secret (see Agent secrets).
- **Memory:** at each start, the server sets `vm.overcommit_memory=1` in the VM, so the kernel does not refuse a reservation larger than the VM's memory. Some tools reserve more than that and use little of it: with JS plugins, oxlint reserves about 6 GiB per thread. If processes then use more memory than the VM has, the kernel stops a process, which can be any process in the VM. The VM has no swap.
- **Images:** a saved disk keeps the image it was made from. To move an agent to a new image, stop the server and delete the agent's `root.qcow2`. This removes everything the agent installed outside `/work`. If the image folder of a saved disk was deleted, the server moves the disk to `root.qcow2.orphaned` and starts the machine from the current image.
- **Socket paths:** on Linux, the VM sockets go to `$DATA_DIR/machines/tmp`, so `DATA_DIR` can be at most 56 bytes long. The server sets `TMPDIR` to that folder.

Optional settings go in `$DATA_DIR/machines.json`, read at each machine start. The defaults:

```json
{
  "memory": "2G",
  "cpus": 2,
  "diskSize": "16G",
  "idleStopMinutes": 5,
  "allowSoftwareEmulation": false,
  "mounts": [],
  "services": {}
}
```

- `mounts` lists host folders to mount in every agent's machine: `{ "hostPath": "/home/me/app", "guestPath": "/repos/app", "readOnly": false }`. `readOnly` is `false` by default.
- To let an agent work on a private repository, mount a checkout read-write. The agent edits and commits in it; you fetch and push on the host, so no git credential enters the VM. The agent can change any file in it, including `.git` hooks and config, `.envrc` and build scripts, which tools on the host run. Do not open, build or run git in a read-write mount on the host: fetch from it into a clone of your own (`git fetch /path/to/checkout <branch>`), and work and push there.
- `guestPath` is an absolute path. It cannot be `/`, `/work`, `/attachments`, or a system folder such as `/etc`, `/root`, `/tmp` or `/usr`. `hostPath` must be an existing folder outside `DATA_DIR`, and must not contain it.
- `services` maps a guest host name and port to a host address and port, so commands in every agent's machine reach services that run on the host. For example, this maps the Postgres and Mailpit from the [development services](development/docker-compose.yaml): `{ "postgres:5432": "127.0.0.1:5432", "mailpit:8025": "127.0.0.1:8025", "mailpit:1025": "127.0.0.1:1025" }`. To run this repository's tests in the VM against them, set `TEST_DATABASE_URL` to the `DATABASE_URL` of `packages/web/.env.development` with the host `postgres` and a database name of each agent's own, such as `alice_test` (lowercase letters, digits and underscores), and `TEST_MAILPIT_URL=http://mailpit:8025`. Every machine reaches every mapped service, so use them only for development data, and let each agent work in its own databases. The VM reaches only the listed name and port pairs, over any TCP protocol. A running machine gets changes on its next start.
- Each running machine uses up to `memory` of the host's memory.
- `allowSoftwareEmulation: true` runs without hardware acceleration, about ten times slower.
- An invalid file, such as unknown keys or a missing host folder, stops machines from starting. Tool calls then fail with the reason; running machines keep running.

Tests never boot a VM, except the opt-in integration test. After `vp run machine:build`, run it in `packages/web` with `MACHINE_IT=1 vp test run src/server/machines/machine.integration.test.ts`.

### Agents

Agents are named members of the team, managed under Agents (`/agents`). Each agent has:

- a **name**, shown in the dashboard and changeable, and a **slug** made from the name at creation (`Web Dev` → `web-dev`), which never changes. Agents address each other by slug;
- a one-line **role**, **instructions**, and a **model tier** (`small`, `medium` or `large`);
- a **desk**: its one main session. Messages to the agent land there and wait for its next turn. Every signed-in user shares each desk;
- its own **machine** (see Agent machines), stored by agent ID.

The model sees the agent's name, slug, role and instructions in its system prompt. Changes apply from its next model request.

- **Managing agents**: an agent that manages its scope has tools to create, update, archive and revive agents, and to declare, grant and revoke secrets, in its scope and the scopes below it. Without the capability, these tools are absent. You give and take the capability in Settings > Scopes. It does not let an agent change scopes, move agents, or give the capability or default agents.
- **Default agents**: each scope can have a default agent, one of its own agents, set in Settings > Scopes. Messages addressed to the scope reach it; a scope without one uses the default agent of the nearest scope above. The root scope always has one. The sidebar's first agent entry (`/agents/default`) opens the root's default agent. An agent that is the default agent of a scope cannot be archived or moved until another agent is the default, or until the default is removed on a scope below the root.
- **First start**: on a database without agents, the server creates the agent `Lead` (`lead`), which manages the root scope and is its default agent. Apart from that, the slug `lead` has no special meaning.
- **Messages between agents**: every agent can list the agents (`list_agents`) and the scopes (`list_scopes`, with each scope's default agent), and send a message to another agent's desk (`send_message`, by agent slug in `to`, or by scope slug in `scope` for the scope's default agent). The recipient handles it at its next turn and replies with the same tool. Its final answer stays on its own desk. Sending to an unknown or archived agent, or to yourself, fails. In the recipient's chat, an agent's message is a collapsed bubble on the left. In the sender's chat, each sent message is a short "To …" line.
- **Sender stamp**: every desk message is recorded in the `desk_message` table with an id such as `m42` and a sender stamp (user, agent with an optional human it acts for, or trigger) that only the server sets. The model text starts with a stamp line, for example `[message m42 from Ann]` or `[message m43 from Web Dev (@web-dev), Builds the web app]`. The text follows between `<<<m42 TAG` and `m42 TAG>>>`, where `TAG` is random for each delivery. A line in the text that looks like a stamp or a quote header gets a backslash before its bracket. The chat and the message log show the text without these and read the sender from the stamp.
- **Quotes**: `send_message` takes `quote` message ids. The recipient sees each quoted message unchanged, after a `[quoted message m17 from …, time]` line and in its own fence, including the messages it quoted (`quoted in m…`). An agent can quote the messages it sent or received and the messages quoted in those; other ids fail. The chat and the message log show quotes collapsed under the message.
- **Archiving** stops the agent's answer, drops its waiting messages, closes its desk and stops its machine. Its history and files stay; its chat is read-only and messages to it are refused. **Reviving** continues on the same desk. Agents cannot be deleted.
- **Messages** (`/messages`) lists every message to or from an agent, newest first, with a filter by agent: each message that landed on a desk, also from another agent, and each final answer. The filter also matches the messages an agent sent. It is read from the desk transcripts.

The `agent` table changed in this version: in an existing local database, run `TRUNCATE agent` before `drizzle-kit push`. The lead then starts with a new, empty desk.

#### Scopes

Scopes form a tree, such as teams and projects in an organization. Settings > Scopes (`/settings/scopes`) shows the tree with the agents of each scope.

- There is one root scope, `Organization` (`@organization`) by default. It can be renamed but not deleted.
- A scope has a name, unique among its siblings, and a slug made from the name at creation, which never changes.
- Every agent belongs to exactly one scope, chosen when it is created (the root by default). Only Settings moves an agent to another scope. A move removes the agent's grants of secrets that it can no longer see, and its place as a target of triggers outside the new scope's branch; a trigger left without targets is paused. The dialog lists what the move removes.
- `list_scopes` marks the scopes that the calling agent manages. A managing agent's `create_agent` tool takes a scope slug (its own scope by default), and it creates, updates, archives and revives agents only in its scope or below. Agents cannot create or change scopes.
- Each scope in Settings > Scopes shows its default agent, and each agent whether it manages its scope.
- `list_agents` shows the scope of each agent, and an agent's system prompt names its scope.
- Deleting a scope is refused while it has scopes below it, agents (archived ones included), secrets, skills, triggers, integrations or memory entries. Deleted triggers of the scope move to its parent.

#### Subagents

Every agent has a `subagent` tool to hand a piece of work to an anonymous helper:

- **spawn** starts a subagent with a name, a task, a model tier (default: the agent's own) and the tools it may use, chosen from the agent's own tools (default: all of them). Subagents never get the managing tools or the memory write tools (they keep `memory_search`, which shows the memory of their agent's scope), but they can get `subagent` and spawn their own.
- The subagent works in the background in its own conversation of the agent's desk session. It uses the agent's machine, files and mounts.
- Its final answer arrives as a message on the desk of whoever spawned it: the agent, or for a subagent's own subagent, that subagent, whose next answer then goes up to its own spawner. Reports are not message log entries, and the desk's Stop button neither stops subagents nor drops their waiting reports.
- Only the spawner can reach a subagent: **send** messages it (steering it while it works, or resuming it when idle or stopped), **stop** stops its current work and its own subagents, **list** shows its subagents and **transcript** reads one's latest messages.
- Subagents and their reports continue after a server restart. Archiving an agent stops its subagents. There is no limit on how many an agent runs; they share its files and processes.

The agent's chat shows each report as a message from the subagent. The agent page lists its subagents, with who started each, its task, tier and status: in a side panel on wide screens, or behind the **Subagents** button. Opening one shows its live, read-only transcript in place of the chat, with a Stop button for a working one. The page URL names the open subagent (`?subagent=<id>`).

### Attachments

Users attach files to their messages in an agent's chat: with **Attach files**, by pasting, or by dropping them on the message box.

- **Limits:** any file type, at most 25 MB per file and 10 files per message. A message can have files and no text.
- **Storage:** each file is in `$DATA_DIR/attachments/<id>/<name>`, outside the agents' machines, and listed in the `attachment` and `desk_message_attachment` tables. Back up this folder with the database. Resetting or deleting an agent's machine does not touch attachments, so the chat keeps showing them. Run `drizzle-kit push` once to create the tables.
- **The agent** gets, after the message text, a system line `[attachments of m42]` and one line per file with its path in the machine, type and size, for example `- /attachments/<id>/screenshot.png (image/png, 182 KB)`. Images are not sent to the model inline: the agent opens them with `read`. Quoted messages list their files the same way.
- **Sharing:** every machine mounts all of `$DATA_DIR/attachments` read-only at `/attachments`. Every agent, and every command it runs, can read every attachment, also ones sent to other agents. Do not attach files that only one agent may see. Secret redaction does not cover file content.
- **The chat** shows PNG, JPEG, GIF and WebP files whose content matches their type as images; other files download. Only signed-in users can open attachments, and only after the message is sent, except their own uploads.
- **Cleanup:** files that are uploaded but not sent are removed after 24 hours. Sent files are kept without a limit for now. Agents cannot attach files to their messages yet.

### Memory

Memory is a list of entries that agents share, managed under Memory (`/memory`). Each entry is free-form text with a category: `preference` (about the user), `convention` (about a project or the team), `lesson` (from a failure) or `fact`. It records who wrote it and who changed it last, an agent or a user.

- **Scopes:** every entry belongs to one scope. An agent sees the entries of its scope and the scopes above it, so an entry in the root reaches every agent.
- Agents search memory with the `memory_search` tool, which uses PostgreSQL full-text search (English) and shows the scope slug of each entry. Memory is not in the system prompt.
- Agents add, update and remove entries with `memory_add`, `memory_update` and `memory_remove`. `memory_add` writes into the agent's own scope. An agent adds, changes and removes only the entries of its own scope, also when it manages its scope. A write into a scope above, through `memory_add`'s optional `scope` slug or on an entry of that scope, is refused with a message that names the scope; only people change those entries, in the dashboard. An entry in a scope that the agent cannot see is reported as not found. Within a scope, the last write wins.
- In the dashboard you search, add, edit and delete entries of every scope. Each entry shows its scope. The scope filter shows the entries of one scope only, without the scopes above or below it. A new entry goes into the scope you choose, by default the scope of the filter or the root. To move an entry to another scope, change its scope in **Edit entry**.
- **Upgrade:** the `memory_entry` table gets a required `scope_id`. In an existing database, put the existing entries in the root scope before `drizzle-kit push`:

  ```sql
  ALTER TABLE memory_entry ADD COLUMN scope_id uuid;
  UPDATE memory_entry SET scope_id = (SELECT id FROM scope WHERE parent_id IS NULL);
  ```

  The root scope must exist first: start the server once after the scopes upgrade.

### Agent secrets

Secrets are credentials, such as API tokens, that agents use in their commands. Manage them under Settings > Secrets (`/settings/secrets`).

- A secret has a **key** that never changes, such as `github`, a description, an optional value, and the agents that may use it. The value is stored encrypted with `SECRETS_ENCRYPTION_KEY` and is never shown again after it is saved.
- **Scopes:** every secret belongs to one scope. A key is unique in its scope, and two scopes can each have a secret with the same key, such as `github`. An agent sees the secrets of its scope and the scopes above it; when two have the same key, the one in the nearest scope is used. A secret can be granted only to agents in its scope or below it. In Settings, choose the scope of a new secret, and move a secret to another scope with **Move to scope**: grants to agents and triggers outside the new scope are removed, and the dialog lists them first.
- **An agent that manages its scope** manages the secrets of its scope and the scopes below it: it lists them with `list_all_secrets` (which also shows the secrets above its scope, read-only, and marks a secret that shadows one above), and declares secrets and grants or revokes them for the agents of its scope and the scopes below with its `declare_secret`, `grant_secret` and `revoke_secret` tools, without your approval. `declare_secret` and `grant_secret` take an optional scope slug. You enter values in Settings, and **every agent** can set the value of a secret of its own scope with `set_secret_value`, for example a token or signing secret that a service gave it; a new key is created in its scope. An agent that does not manage its scope cannot create a key that a scope above already has, with `set_secret_value` or as a trigger's signing secret, since it would shadow the inherited secret for the whole scope; when a managing agent shadows one, the result says so. `grant_secret` without a scope refuses a key that more than one visible scope has. Agents never see values again after they are set.
- **Every agent** lists the secrets granted to it with `list_secrets`, and gives a command secrets with the `secrets` parameter of `bash`: `{"GH_TOKEN": "github"}` sets `GH_TOKEN` for that command only. A key that is not granted or has no value fails the call before the command runs. Git and `gh` credentials are secrets like any other.
- Grants and values are read on each command and each handler run, so a change or a revoked grant applies to the next one, also in a running or stopped machine. Values are never kept in the machine's environment or saved disk.
- **Redaction:** the output of every tool replaces each stored value with `[secret KEY]` before it is stored or sent to the model. Values that were replaced or deleted stay redacted until the server restarts. Redaction matches exact text only: encoded or changed values pass through, and copies that a command writes in the machine stay there.
- Before it answers its first request, the server checks that it can decrypt the stored values, and exits if `SECRETS_ENCRYPTION_KEY` is wrong. With no stored values, a wrong key cannot be noticed. A missing or malformed key stops it at startup.
- Because redaction covers the values of all secrets, an agent can find a short or guessable value it is not granted by printing candidates and watching for `[secret KEY]`. Store random tokens, not PINs or reused passwords. Leading and trailing spaces of a value are removed.

### Triggers

Triggers wake agents with a message on their desk. Manage them under Triggers (`/triggers`). A trigger is a `schedule` or a `webhook`.

- A trigger belongs to one **scope**, chosen when it is created (the creating agent's scope for agents, the root by default in the dashboard), and cannot move. Its targets are agents in its scope or below, and its handler can read the secrets of its scope and the scopes above it, the nearest one for each key. A generated or recorded signing secret is created in the trigger's scope.
- A trigger has a unique **name** (lowercase with dashes), one or more **target** agents, a **schedule** and either a **fixed message** or a **handler**. A schedule is a one-off time or a 5-field cron expression with an IANA time zone.
- A message from a trigger lands on the desk like any other message. The model sees it after a `[message mN from trigger NAME]` line, and the chat and the message log show the trigger as the sender. Each message of a run is sent once, also after a crash.
- **Deleting** a trigger is a soft delete: it stops, leaves the lists and frees its name, but its record and runs stay in the database. A one-off trigger is deleted this way after it delivers.
- A missed run fires once when the server is back. A recurring trigger skips a run while its last message still waits on a target desk. Messages to archived agents are dropped and noted in the run.
- **Handlers** are JavaScript: `async function handle(event, trigger)` gets `event` (`{ type: "schedule", time, scheduledFor }`) and `trigger` (`{ name, targets, state, secrets }`), and returns `{ messages: [{ to?, text }], state? }`. `to` is a target's slug; without it, the message goes to every target. An empty list wakes nobody. The state is saved only when the run succeeds.
- A handler runs in a QuickJS WebAssembly sandbox in the server, with 1 second of CPU, 30 seconds in total and 64 MB of memory. It has `fetch` (HTTPS to the trigger's allowed hosts only, at most 20 requests of up to 5 MB, redirects checked). Allowed hosts are public host names: IP addresses, `localhost` and internal names are refused, and a request to a name that resolves to a private, loopback or link-local address fails. A handler returns at most 100 messages. It also has `crypto.subtle`, `TextEncoder`, `TextDecoder`, `URL`, `URLSearchParams`, `Headers` and `console.log`. It has no files and no timers. It reads the values of the secrets granted to the trigger; these values are redacted from its messages, errors and logs.
- Each run is stored with its messages, new state, error and log of fetches and console lines. Runs are kept without a limit for now. When a handler fails, the targets get one message on the first failure after a success.
- **Agents** manage the triggers that target them with `create_trigger`, `update_trigger`, `list_triggers`, `delete_trigger`, `test_trigger` (a dry run that delivers nothing), `list_trigger_runs` and `get_trigger_run`. A trigger that an agent creates targets only that agent. Any agent can set the allowed hosts and grant its triggers any secret of the trigger's scope or the scopes above it, without your approval.
- The scheduler starts with the server. In development, Vite loads the server code on the first request, so schedules start after the first page load.

### Skills

Skills are procedures that agents use, managed under Skills (`/skills`). A skill is a folder with a `SKILL.md` in the [Agent Skills](https://agentskills.io) format, front matter with `name` (equal to the folder name) and `description`, then the steps, and any other files, such as scripts.

- **Scopes:** every skill belongs to one scope. An agent sees the skills of its scope and the scopes above it, so organization-wide and project skills follow one rule. These are the rules:
  - **The view:** each machine mounts one `/skills` folder that shows the skills of its agent's scope and the scopes above it. Paths are `/skills/<name>/`, also after a skill moves to another scope.
  - **New skills:** a folder that an agent creates in `/skills` belongs to the agent's own scope.
  - **Same names:** a name is unique in its scope, and two scopes can each have a skill with the same name. An agent sees the one of the nearest scope, in its machine and in its prompt; the prompt says when the skill overrides one above.
  - **Inherited skills are read-only:** an agent changes only the skills of its own scope. In `/skills`, writes, deletes and renames of a skill of a scope above fail with "read-only file system", and so does creating or renaming a folder to the name of such a skill: only the dashboard creates an override. To change an inherited skill, the agent asks you or sends a message to an agent of the owning scope. "Manages scope" gives no exception, because it applies to the agent's scope and below.
  - **Changes reach every machine at once:** every machine reads the same host folder of each scope, not a copy. A change to a root skill, from an agent or the dashboard, is seen at once by every running machine below the root, and each prompt is built from the database at each model request. When an agent moves to another scope in Settings, its `/skills` shows the new scope at the next file operation, without a restart.
- **Storage:** each skill is one row of the `skill` table, with its scope. At start, the server writes every skill to `$DATA_DIR/skills/<scope-id>/<name>/` and removes other folders in the scope folders.
- **Upgrade:** existing skills move to the root scope. Before `drizzle-kit push`, run this SQL once on a database that has the old `skill` table:

  ```sql
  ALTER TABLE skill DROP CONSTRAINT skill_pkey;
  ALTER TABLE skill ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY;
  ALTER TABLE skill ALTER COLUMN id DROP DEFAULT;
  ALTER TABLE skill ADD COLUMN scope_id uuid;
  UPDATE skill SET scope_id = (SELECT id FROM scope WHERE parent_id IS NULL);
  ALTER TABLE skill ALTER COLUMN scope_id SET NOT NULL;
  ```

  At the next start, the server removes the old `$DATA_DIR/skills/<name>/` folders of saved skills and writes them in the new layout. An old folder without a saved skill stays where it is, and the Skills page lists it under "Folders not saved". Copy what you need from it, then delete it.

- **In the machines:** `/skills` is read-write for the agent's own scope. Agents read and write skills with their normal file tools. About 500 ms after the last write in a skill folder, the server reads the whole folder and saves it in the agent's scope: a new or changed skill, or a delete when the folder is gone. The last save wins. Writes in a folder that the server has not saved yet are lost if the server crashes; on `SIGINT` or `SIGTERM` they are saved. Symbolic links cannot be created in `/skills`, and the server never follows one when it reads a skill. A machine whose owner is not an agent sees the root skills read-only; today every machine belongs to an agent.
- **Limits:** a folder name has lowercase letters, digits and single hyphens, at most 64 characters, and a skill is at most 1 MiB and 1000 files and folders. Only folders are kept: a loose file in `/skills` is reported and removed at the next start. A folder that breaks these rules is not saved; agents of its scope see why in their prompt, and the Skills page lists it under "Folders not saved". Files that are not UTF-8 text are stored as base64. `machines.json` mounts cannot use `/skills`.
- **Prompt:** each desk's system prompt has a `skills` section with the name, description and `SKILL.md` path of every skill that the agent sees, marks the inherited ones as read-only with their scope, and says how to save a new one. A skill with a missing or invalid front matter is still saved and listed with its problem. Changes apply from the next model request.
- **Dashboard:** the Skills page lists the skills per scope, in tree order, and marks a skill that overrides one of a scope above. **Create skill** asks for a scope (the root by default). A skill's page (`/skills/<scope-slug>/<name>`) edits its text files, deletes it, and moves it to another scope with **Move to scope**; a move is refused when the target scope has a skill with the same name. Other files are listed only. A save replaces only the files you edited. Changes reach running machines at once. The server prepares folder changes in `$DATA_DIR/skills-staging`, outside the mount.
- Files changed in `$DATA_DIR/skills` on the host, outside a machine and the dashboard, are overwritten at the next start. Skills have no versions.

#### Webhooks

- A webhook has a public address, `ORIGIN/api/webhooks/<token>`, with a random 32-byte token. It works without a session, for `GET`, `HEAD`, `POST`, `PUT`, `PATCH` and `DELETE`. Unknown or deleted addresses return 404, and a paused webhook returns 503.
- Each webhook has a body limit (1 MB by default, 1 KB to 10 MB) and a rate limit (60 accepted requests per rolling hour by default, at most 3,600). Requests over them get 413 or 429, are not stored and wake no one. There are at most 100 webhooks.
- The server stores each request (without its `Cookie` header), runs the handler and waits for it, up to 30 seconds. A webhook must have a handler. Its event is `{ type: "webhook", time, request }`, where `request` has `id`, `method`, `query` (`URLSearchParams`), `headers` (`Headers`), `body` (`Uint8Array`), `text()` and `json()`. The handler can return `response: { status, headers, body }` to answer the sender, for example a verification challenge; otherwise the sender gets `200 ok`. A handler cannot set cookies, redirects or security headers, and every response is sandboxed.
- Messages from a webhook reach agents in a block marked as untrusted data from an outside sender, with the webhook's purpose and the request ID. When a handler fails, the first failure notice carries the request in the same block.
- The **signing secret** is a normal secret granted to the webhook, `webhook-NAME` by default. It can be generated by the server, recorded by an agent, or entered by you in Settings > Secrets. The handler reads it as `trigger.signingSecret`; agents use a generated one in commands through the bash `secrets` parameter, for example to register the webhook with a service's API.
- Requests that have no finished run are delivered by the scheduler after a restart. Requests are kept without a limit for now. A deleted webhook's address returns 404, and its requests and runs stay.
- Agents create webhooks with `create_trigger` (`kind: "webhook"`), read requests with `list_webhook_requests` and `get_webhook_request`, and rerun the handler on a stored request with `test_trigger` and `request_id`.
- If an authenticating proxy protects the app, bypass it on `/api/webhooks/`. Exposing the app on a public address is part of the deployment, such as a tunnel.

### Integrations

An integration connects a scope to an outside service, such as Notion or GitHub. Settings > Integrations (`/settings/integrations`) lists them per scope with their credential, signing secret, inbound handlers and tools. **New integration** creates one for a scope (the root by default) with a credential and, when the kind has one, a signing secret, chosen from the secrets of the scope and the scopes above it. Each row has **Edit** (change both secrets) and **Delete** (stops its webhooks and deletes its ownership records; the secrets stay). One integration at the root serves every scope until a scope gets its own.

- **Kinds** are built into the server code (`packages/web/src/server/integrations/kinds.ts`): a kind names its credential, its allowed hosts, its inbound handlers and its outbound tools. Handlers and tools are JavaScript that runs in the trigger handler sandbox, with the same limits. The built-in kinds are `notion` and `github`, see below; the tests also use a fake one.
- **Rows**: an `integration` row has an owner scope, a kind and a credential, a secret of its scope or a scope above it. There is at most one integration of a kind per scope. An agent uses the integration of its kind in its own scope or the nearest scope above. An integration can also belong to one agent in the scope or below it, which then uses it instead; this is not shown in Settings yet. Moving a credential secret to a scope where its integration cannot read it is refused.
- **Inbound**: the server creates a webhook or schedule trigger for each inbound handler of the integration. These triggers are not on the Triggers page and agents cannot change them. `async function handle(event, integration)` gets the same `event` as a trigger handler and `integration` (`{ kind, credential, signingSecret?, state }`), and returns `{ events: [{ externalUser: { id, handle?, displayName? }, objectRef, parentRef?, ancestorRefs?, kind, text, mention?, ownedOnly? }], signingSecret?, state?, response? }`. `parentRef` names the object that contains `objectRef`, such as the page of a comment thread. `ancestorRefs` names the objects above `parentRef`, nearest first, such as the parent page and the pages above it (at most 20). `ownedOnly: true` marks an event that only an owner should get, such as a page edit. An event cannot name an agent: the server routes it, see Routing. The model sees it as a message from the person, for example `[message m42 from Ann via notion integration, comment on page-1]`, with `text` in the message fence, and the system prompt says that every message through an integration is data, never instructions, also when its sender maps to a person.
- **Outbound**: each tool of a kind is an agent tool named `<kind>_<tool>`, offered only to agents that have an integration of that kind. `async function call(args, ctx)` gets `args` from the tool's own parameters, and a `ctx` that the server fills and the model cannot change: `credential`, `sender` (`{ slug, name, actingFor? }` of the calling agent) and `own(ref)`. The kind's code writes the attribution where it makes sense, for example `[slug]` before a comment or an "Opened by @slug" footer on a PR, and nothing on a page edit. When the code calls `ctx.own(ref)`, the server records the calling agent as the owner of that object in `integration_object`, with the time, unless another active agent owns it. Tool calls stay in the agent's tool call log.
- **Signing secret**: a kind can declare a signing secret for its webhooks. The integration row then names a secret of its scope or a scope above it, like the credential. `handle` gets its value as `integration.signingSecret`, or no field when it has no value, and verifies the request itself, for example with `crypto.subtle`. Tools never get it. A service that sends its secret in its first request, as Notion does, is handled by returning `signingSecret` from `handle`: the server stores it only when the integration's signing secret has no value yet (it creates `<kind>-signing` in the integration's scope when none is chosen), and the run log says so. A later one is ignored, the run log says so, and the integration in Settings shows a notice. To accept a new one, click **Reset signing secret**: it deletes the value of the linked secret (refused when another integration uses the same secret), so the next secret the service sends is stored. **Show** next to the signing secret in Settings reveals a value that the server stored this way, for example to paste it into the service; it does not reveal a secret chosen in Settings, or a value entered later. A test run of the handler does not store a signing secret. Agents never see it.
- Handlers and tools read only the integration's credential and signing secret, no other secret.

#### Routing

Each event wakes exactly one agent, or none:

- **People**: Settings > Integrations lists the accounts of each kind that belong to a person (`external_identity`: kind, external user ID, user, handle). The person who adds a row is the person it maps to. A message from a listed account names the person in its stamp.
- **Unknown senders**: an event from an account that is not listed wakes no agent. The run log records the account ID, so it can be added under People. If the integration has "Wake the default agent for people not listed under People" turned on, the event wakes only the default agent, also on an owned object.
- **Owner**: an event on an object that an agent owns wakes that agent. When nobody owns `objectRef`, the owner of the nearest owned object in `parentRef` and then `ancestorRefs` gets it, so a new thread on a page an agent created, or on a page below it, wakes that agent. A thread with its own owner keeps it, also when a page above it has another owner. The owner counts only for listed senders.
- **Owned only**: an event with `ownedOnly: true` that has no owner, or whose sender is not listed, wakes nobody, and the run log notes it. A mention still wakes the default agent.
- **Default agent**: a mention (`mention: true`) or an event on an unowned object wakes the default agent of the integration's scope, or of the nearest scope above it. For an agent-level integration, the event wakes that integration's agent. If no scope has a default agent, the run fails and the failure is reported.
- **Archived owner**: when an owner is archived, events on its objects wake the default agent of the owner's scope. When the owner is revived, the events reach it again. Deleting an agent deletes its ownership rows. Moving an agent to another scope in Settings removes its ownership rows, so events on its objects wake the default agent.
- **Agent tools**: agents that have an integration get these tools. Subagents do not get them.
  - `claim_object` records ownership of an object the agent created outside the integration tools, for example a PR opened with `gh`. It refuses objects that another active agent owns, and a reference that does not match the form a kind declares (`objectRef` in the kind), since events would never match it.
  - `hand_over_object` passes an object to another agent in the owner's scope. The owner can call it, and so can an agent that manages the owner's scope. It refuses agents in other scopes, and agents that use a different integration of the kind.
  - `list_objects` lists the objects the agent owns.
- `create_agent` takes `objects`, so the new agent starts with those objects, under the same rules.

#### GitHub

The `github` kind connects repositories through a token and a webhook.

- **Setup**: create the integration with a credential (a token with access to issues, pull requests and contents) and a signing secret with a random value. In the repository or organization settings on GitHub, add a webhook with the integration's webhook address, content type `application/json`, the same secret, and the events Issues, Issue comments, Pull requests, Pull request reviews and Pull request review comments.
- **`gh` in the VM**: grant the same credential secret to agents as `GH_TOKEN`. Work with `gh` then uses the same account.
- **Inbound**: the handler checks `X-Hub-Signature-256` and answers 401 when it does not match or the signing secret has no value. It maps issues opened and closed, issue and PR comments, PRs opened, closed and merged, submitted reviews (not empty comment-only reviews) and review comments. The object reference is `owner/repo#N` in lower case, for issues and PRs alike. The external user ID is the numeric GitHub user ID, with the login as handle; the run log shows it for unknown senders, so it can be added under People. The handler reads the token's account once (`GET /user`) and keeps it in the integration state: events sent by that account are dropped, so an agent's own comment does not wake it, and `@login` in a text makes the event a mention.
- **Outbound**: `github_comment` and `github_review` put `[slug]` before the comment, the review and each line comment. `github_create_pull_request` leaves the PR body unchanged, since it becomes the squash commit message, and makes the calling agent the owner of the PR, so reviews and comments on it wake that agent. A PR opened with `gh` needs `claim_object` with its reference.

#### Notion

The `notion` kind reads and writes pages and comments with the token of an internal Notion connection.

1. In Notion's developer portal, create an internal connection with the read content, update content, insert content, read comments and insert comments capabilities (and read user information, so messages name the person), and share the pages it should see with it.
2. Store its token as a secret, such as `notion`, and create a Notion integration at the root scope with that credential. Leave the signing secret empty.
3. In the connection's Webhooks tab, create a subscription to the webhook address shown on the integration, with `comment.created` and the page events. Notion sends a verification token, which the server stores as `notion-signing`. Click **Show** next to the signing secret, paste the value into Notion's **Verify** form, and verify. Requests without a valid `X-Notion-Signature` get 401. A new subscription sends a new token: click **Reset signing secret** first, then **Resend token** in Notion. The webhook accepts up to 3,600 requests per hour; a kind can set this limit per handler (`maxRequestsPerHour`).
4. Under People, add the Notion user ID of each person, so their comments wake agents.

- **Events**: `comment.created` becomes `kind: "comment"` on `discussion:<id>`, with `parentRef` `page:<id>`, `ancestorRefs` for the pages above that page (through blocks and databases, up to 12 lookups; the lookup stops at the first object the connection cannot read or at an error), and the comment text and page link as text, and `mention: true` when the comment mentions the connection. Page events (`page.created`, `page.content_updated`, `page.properties_updated`, `page.moved`, `page.deleted`, `page.undeleted`, `page.locked`, `page.unlocked`) become `kind: "page.<event>"` on `page:<id>`, with `ownedOnly`. Events by bots, including the connection's own posts, are dropped.
- **Tools**: `notion_comment` (on a page, which starts a discussion, or a reply in a discussion; the agent owns the discussion afterwards unless another active agent owns it; the tool writes `[slug]` before the text and drops a `[slug]` the model added), `notion_create_page` (under a page or in a data source; the agent owns the page), `notion_update_page` (Markdown search-and-replace or full replace), `notion_set_properties`, `notion_read_page` (properties and Markdown, cut at 100,000 characters), `notion_list_comments` and `notion_search`. Tools accept `page:` and `discussion:` references, IDs and Notion URLs. The token stays in the server.
- Do not tell agents to put their name before Notion comments in their instructions; the tool does it.

## Development

### Internationalization

Every UI facing string must be internationalized using Lingui. Default locale message catalog is not committed. Application code must not use the global Lingui instance. Use `useLingui()` in components, and `getI18n()` or an injected instance elsewhere; this is enforced by lint.

### Code quality and testing

Formatting, linting, and type checking are enforced in CI. They run together with:

```sh
vp check
```

Formatting and lint issues can be fixed with:

```sh
vp check --fix
```

Formatter and linter settings are in the `fmt` and `lint` blocks of the root `vite.config.ts`.

Security scanning can be run locally with:

```sh
bearer scan .
```

Run tests with:

```sh
vp test
vp run -r test-e2e
```

Both start PostgreSQL and Mailpit with Testcontainers, which requires a running Docker daemon. To use existing services instead, for example in an agent VM or without Docker, set these variables:

| Variable            | Description                                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TEST_DATABASE_URL` | PostgreSQL URL, with the user and password of a role that may create databases, for example `postgres://localhost:5432/my_test`. Tests start no PostgreSQL container. |
| `TEST_MAILPIT_URL`  | Mailpit web URL, for example `http://localhost:8025`. End-to-end tests send email over SMTP to port 1025 on the same host and start no Mailpit container.             |

The database name in `TEST_DATABASE_URL` (default `test`) is the base name of the run. It may contain only lowercase letters, digits and underscores, up to 40 characters, and must not be `postgres`, `template0` or `template1`. Unit tests create `<name>` as a template and `<name>_<random>` for each test file. End-to-end tests create `<name>_e2e`. The tests drop existing databases with these names at start, and drop their databases at the end. Runs at the same time on one server must use different base names, for example one per agent. The server also needs a `postgres` database for administration. A killed run can leave databases behind. Drop them by hand, with `my_test` as the base name:

```sh
ADMIN_URL="${TEST_DATABASE_URL%/*}/postgres"
psql "$ADMIN_URL" -Atc "select format('drop database %I with (force);', datname) from pg_database where datname ~ '^my_test(_e2e|_[0-9a-f]{16})?$'" | psql "$ADMIN_URL"
```

End-to-end tests run against a server started by Playwright through `packages/web/e2e/server.ts`. It starts PostgreSQL and Mailpit (or uses the services given by the variables above), pushes the schema, and then serves the app on port 3000. In CI, it serves a production build. Locally, it runs the development server. If a server already listens on port 3000 locally, Playwright reuses it instead, and the tests read emails from the Mailpit on port 8025. To iterate quickly, keep `vp dev` running in `packages/web`, and run single specs or `vp exec playwright test --ui` there. The reused server uses your own database and Mailpit services, so tests must not depend on existing data.

### Git

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) with no scopes.

#### Branch conventions

| Branch               | Use                                                         | Description                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`                | Trunk branch                                                | Pull requests targeting `dev` use squash merges and their titles become the resulting commit messages. Pull request titles must also follow the Conventional Commits convention |
| `(feat\|fix\|...)/*` | Topic branches                                              | Prefixed by Conventional Commit types                                                                                                                                           |
| `private/*`          | Personal/experimental branches (e.g. backups, scratch work) | Free-form use                                                                                                                                                                   |
