---
title: Models and pools
description: "Model connections in Settings > Models, Anthropic subscriptions through Claude Code, and the named model pools that agents use."
order: 3
---

# Models and pools

Agents use the connections in Settings > Models (`/settings/models`). Each connection has its own name and credentials. [Administrator agents](../features/administration.md) can manage connections and pools too, except subscription sign-ins. One supplier can have several connections, for example for several accounts.

| Supplier                   | Authentication                                                          |
| -------------------------- | ----------------------------------------------------------------------- |
| Anthropic subscription     | Claude subscription OAuth through Claude Code                           |
| Anthropic API              | API key, billed separately from the Claude subscription                 |
| Google Gemini API          | API key, billed separately from Gemini subscriptions                    |
| OpenAI                     | Sign in with ChatGPT                                                    |
| OpenAI Codex               | ChatGPT Plus or Pro sign-in                                             |
| GitHub Copilot             | Device authorization                                                    |
| Kimi Code                  | Device authorization or coding-plan API key                             |
| MiniMax                    | Coding-plan API key; global and China variants                          |
| Z.ai Coding                | Coding-plan API key; global and China variants                          |
| Qwen Token Plan            | Plan API key; international individual/existing-plan and China variants |
| OpenCode Go                | Plan API key                                                            |
| Xiaomi MiMo Token Plan     | Plan API key; China, Amsterdam, and Singapore variants                  |
| OpenAI-compatible endpoint | Optional API key, custom URL and model definitions                      |

Gemini subscriptions are not supported. Connections cannot set custom request headers, routing or payloads.

## Connections

**Connections** opens first. Each row shows the capacity weight and any catalog or quota data the provider reports. Use the row menu to edit or remove a connection. Before confirming removal, check which pools lose entries and which models remain.

Both tabs show five rows per page. For longer lists, search connections by name or provider and pools by name or model. The URL keeps each search and page.

- **Plans:** use the plan and region that match the key. A valid API key does not guarantee subscription billing or access to every listed model.
- **Cost:** using or testing a connection can consume provider quota or incur API charges.
- **Capacity weight:** each connection starts at 1 and accepts any positive finite decimal. Edit it in the connection details. Values such as 1, 5 and 10 express relative capacity, not quota, concurrency limits or guaranteed traffic shares.
- **Kimi keys:** a replacement key for an existing Kimi connection is tested before it is saved. If the test fails, the old credentials stay.
- **Device sign-in:** Copilot and Kimi show a user code and a verification link while the server waits for authorization. Copilot accepts an optional GitHub Enterprise domain.

## Refresh models

In Settings > Models, open a connection’s actions menu and choose **Refresh models**. Opening Settings or a model picker does not refresh a catalog.

- **pi catalog:** connections of the same supplier share a public catalog from pi.dev that matches the installed client version. The request does not use connection credentials. Bundled models remain available even when the latest catalog omits them.
- **Claude Code CLI:** The signed-in CLI determines available models, aliases and reasoning efforts. Refresh downloads the public Anthropic catalog from pi.dev without sending credentials, account details or model IDs. For each resolved ID, valid live metadata takes precedence over bundled prices, inputs and limits. If the request fails or an entry is missing or invalid, refresh tries the bundled entry. If neither works, the model is **Metadata incomplete** and cannot be added to pools. Existing entries keep their last valid definition and route when the CLI still confirms the same model and capabilities.
- **Compatible endpoints:** in the endpoint editor, choose **Load models** to list model IDs, then select the IDs to add. If the response body exceeds 1 MiB, the editor shows “The model list is too large.” Configure and save each model’s runtime settings manually. These connections do not use **Refresh models**.
- **Failures:** Retry checks the same source. A failed check keeps the previous catalog and last successful check time. If a source returns no models, the check time advances and Settings reports the empty result. Only bundled models and definitions retained for existing selections remain.
- **After a pi upgrade:** saved catalogs belong to one version of the pi packages. When an app update changes that version, connections that use **Refresh models** start from the bundled models again, so refresh them. Claude Code CLI connections each need their own refresh; other connections to the same supplier share one. Compatible endpoints keep their models. If a pool entry names a model that is neither bundled nor in the refreshed catalog, replace the entry. Until then, sessions on that model move to another model in the pool, or fail if the pool has none.
- **Existing selections:** refresh does not edit pools or switch running sessions. When the catalog drops a model or stops supporting a configured thinking level, the app keeps the prior definition for existing selections, not new pool entries. If the CLI reassigns a saved alias to a different model, requests through that selection stop rather than silently using the replacement.

Refresh does not run inference. A listing does not prove account access, and omission does not prove a model is unavailable. A connection test does not verify every model.

## ChatGPT sign-in

- Sign-in uses a loopback callback on server port 1455.
- On a remote server or in a container, finish sign-in in your browser and paste the full final redirect URL into Settings, even if the browser cannot load it. Pasting only the authorization code does not work.
- A server runs one ChatGPT sign-in at a time. Free an occupied callback port before retrying.
- The server keeps its installation UUID in `$DATA_DIR/model-provider-device-id`. Keep this file across restarts.

## OpenAI Codex sign-in

- Add **OpenAI Codex** to use models from the Codex catalog. Existing OpenAI connections keep their models and sign-in.
- Choose browser sign-in or device code. For browser sign-in on a remote server, paste the full final `http://localhost:1455/auth/callback` URL into Settings even if the page fails to load. For device code, follow the verification link; the account must allow device-code sign-in.
- A catalog entry does not guarantee access on every plan. Test the connection and add one of its models to a pool.

## Credentials

- Credentials are stored encrypted in PostgreSQL with a key derived from `AUTH_SECRET`. After `AUTH_SECRET` changes, sign in again or re-enter each key.
- The server ignores provider environment variables such as `ANTHROPIC_API_KEY` and `GEMINI_API_KEY`.
- Credentials and model calls stay on the server and never reach agent machines.
- Anthropic API continuation state is isolated per connection and resolved credential. Switching connections or rotating credentials sends full history instead of another account’s continuation reference. Closing the agent session releases its connection-specific state.

## Anthropic subscriptions

Anthropic subscription connections send requests through the Claude Code CLI (`claude -p`), with code adapted from [pi-claude-code](https://github.com/earendil-works/pi-claude-code). Anthropic API-key connections do not need Claude Code.

- **Install:** install Claude Code on the server, for example with `brew install --cask claude-code` or `npm install -g @anthropic-ai/claude-code`, or set `CLAUDE_PATH`. Settings warns when the server cannot find it. A checkout with development dependencies also has a pinned test copy, which package scripts find before the one on `PATH`. Set `CLAUDE_PATH` to choose another.
- **Sign-in:** happens in Settings. Each request runs `claude` with the connection's access token in `CLAUDE_CODE_OAUTH_TOKEN` and the connection's config folder, `$DATA_DIR/claude/<connection id>`. `claude auth login` and `~/.claude` are not used.
- **Environment:** `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables, so server secrets do not reach it.
- **Replay:** the server keeps mid-session prompt updates without adding cache markers to them. It skips failed and aborted answers and their tool results. If a retained tool call has no result, the model receives an error result instead.
- **Quiet turns:** after an answer that contains only thinking, the next request replays the desk history in a fresh Claude Code process. The replay leaves that answer out and keeps the messages around it.
- **Tools:** Claude Code runs no tools. The model sees the agent's tools, and each tool call returns to the agent.
- **Request content:** `claude` runs in the empty folder `$DATA_DIR/claude/<connection id>/workspace`. The server strips the environment description that Claude Code adds (working directory, git state, platform, shell). Claude Code's billing header, identity line, model name and date stay in the request.
- **Billing:** a turn that Claude Code bills to usage credits instead of the plan fails with an error.

## Plan quota

- **Where:** Settings > Models lists the quota windows reported for Claude subscriptions and OpenAI Codex connections, each with a bar and the percent used, and when it resets. If the provider has not returned a reading, the connection does not show a usage percentage.
- **History and forecasts:** **Plan history** opens Monitoring > Plans, which charts the current window with a forecast and the past windows.
- **Claude extra usage:** when enabled, the row shows the amount spent and limit if available. When disabled, it shows **Off** below the quota bars. The clock shows the age of the quota reading.
- **Updates:** Claude Code and Codex responses can supply quota readings. Settings requests fresh values every minute while open. The regular ChatGPT connection and other providers do not show plan quota.
- **Background updates:** At startup and every 5 minutes, the server checks Claude subscriptions and OpenAI Codex accounts. It skips accounts with a quota reading in the last 15 minutes. Checks use usage endpoints, not model calls, and do not start machines.
- **Limits:** Settings and background checks share requests. The server waits at least 3 minutes between Claude usage requests and 1 minute between Codex requests per connection. Rate limits can extend the wait. A failed check leaves the last reading and its update time unchanged.

## Model pools

Open **Model pools** and choose **New pool**. Each pool lists its models with their thinking levels and connections. Use the row menu to edit it or make it the default. A warning dot on the tab means the default is missing or has no available model.

A pool has a name of 1 to 40 characters, unique ignoring case, and up to 10 unordered entries. Each entry selects a model, a supported thinking level, and either one connection or all connections of a supplier.

- **Default:** a new installation starts with one empty pool named Default. Add an available model before requesting an answer. New agents use the configured default pool unless another is selected.
- **Identity:** agents store the pool ID, so renaming a pool keeps its assignments. The default pool and pools used by agents, including archived agents, cannot be deleted.
- **Connections:** removing a connection removes entries that name it. Supplier entries remain and can use other compatible connections. An empty pool remains but cannot answer requests.

### Model choice

- Entries expand into connection/model pairs only where the connection lists the model and supports the entry's thinking level. Duplicate pairs count once, using the highest of those levels.
- For a new pick, avoid a pair when any applicable connection-wide or matching model window is at least 90% used or exhausted. Feature-scoped and unrelated model windows do not apply. If every pair is near its limit, keep them all rather than reject or queue the request.
- Among the retained pairs, prefer connections with an enabled subscription quota adapter: Claude subscriptions and OpenAI Codex. Consider other connections only when no retained supported plan pair remains.
- Choose a connection first, then choose one of its retained models uniformly. Adding more models to a connection does not give it more lottery tickets.
- Connection tickets are `w * (1 - q) / (1 + 0.1 * N / (w / mean(w)))`. Here `w` is its capacity weight, `q` is the used share of its longest finite connection-wide window, and `N` counts distinct agents or subagents that requested that connection in the preceding hour. Repeated requests from the same agent count once; `mean(w)` uses the distinct eligible connections.
- Selection reads cached quota without fetching. Missing readings and windows that reset since their reading count as unused; exhausted windows count as fully used. If every ticket is zero, use weights and recent load without the remaining-quota factor. Recent load is a heuristic, not a concurrency limit.
- Each agent or subagent keeps its pair across turns and restarts. It picks again only when it changes pool or its pair leaves the pool.
- Thinking-level edits apply from the next request without changing a retained pair. A pool advertises the smallest context and output limits of its available pairs.
- With no available pair, the request fails with "The <pool> pool has no available model." Catalog compatibility does not guarantee successful authentication or remaining quota. Failed requests do not switch to another pair automatically.
- Assistant messages retain the answering connection and catalog model ID. A provider alias such as Claude CLI's `default` can remain an alias; quota-scope matching resolves it separately.

### Agent tools

Use a pool name, not an ID, in `create_agent`, `update_agent` and `subagent` spawn. Omit it to use the configured default when creating an agent, leave the pool unchanged when updating, or inherit the caller's pool when spawning a subagent. An unknown name fails with the list of pool names. `list_agents` shows each agent's pool.

### Upgrading an existing installation

**Stop workers before converting earlier fixed-selector configurations.** Preserve every connection, model, thinking level, default and agent assignment when creating the corresponding pools. Keep an explicit, verified selector-to-pool-ID mapping outside the repository; do not infer identities from mutable pool names.

SQL conversion alone is insufficient. Convert durable subagent registries and root/child model references to the same pool IDs without changing provider-session identities or histories. There is no automatic conversion or compatibility path. Verify both database and durable session state before resuming workers. Restoring historical snapshots can restore old references; verify restored state before scheduling it.
