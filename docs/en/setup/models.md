---
title: Model providers and pools
description: "Model connections in Settings > Model providers, Anthropic subscriptions through Claude Code, and the model pools that agents use."
order: 3
---

# Model providers and pools

Agents use the connections in Settings > Model providers (`/settings/models`). Each connection has its own name, credentials and model catalog. One supplier can have several connections, for example for several accounts.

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

Gemini subscriptions are not supported. Connections cannot set custom request headers, routing or payloads, or discover models from an endpoint.

## Connections

- **Catalogs:** named suppliers use pi-ai's model catalogs.
- **Plans:** use the plan and region that match the key. A valid API key does not guarantee subscription billing or access to every listed model.
- **Cost:** using or testing a connection can consume provider quota or incur API charges.
- **Kimi keys:** a replacement key for an existing Kimi connection is tested before it is saved. If the test fails, the old credentials stay.
- **Device sign-in:** Copilot and Kimi show a user code and a verification link while the server waits for authorization. Copilot accepts an optional GitHub Enterprise domain.

## ChatGPT sign-in

- Sign-in uses a loopback callback on server port 1455.
- On a remote server or in a container, finish sign-in in your browser and paste the full final redirect URL into Settings, even if the browser cannot load it. Pasting only the authorization code does not work.
- A server runs one ChatGPT sign-in at a time. Free an occupied callback port before retrying.
- The server keeps its installation UUID in `$DATA_DIR/model-provider-device-id`. Keep this file across restarts.

## OpenAI Codex sign-in

- Add **OpenAI Codex** to use models from the Codex catalog. Existing OpenAI connections keep their models and sign-in.
- Choose browser sign-in or device code. For browser sign-in on a remote server, paste the full final `http://localhost:1455/auth/callback` URL into Settings even if the page fails to load. For device code, follow the verification link; the account must allow device-code sign-in.
- A catalog entry does not guarantee access on every plan. Test the connection and add one of its models to a model pool.

## Credentials

- Credentials are stored encrypted in PostgreSQL with a key derived from `AUTH_SECRET`. After `AUTH_SECRET` changes, sign in again or re-enter each key.
- The server ignores provider environment variables such as `ANTHROPIC_API_KEY` and `GEMINI_API_KEY`.
- Credentials and model calls stay on the server and never reach agent machines.
- Anthropic API continuation state is isolated per connection and resolved credential. Switching connections or rotating credentials sends full history instead of another account’s continuation reference. Closing the agent session releases its connection-specific state.

## Anthropic subscriptions

Anthropic subscription connections send requests through the Claude Code CLI (`claude -p`), with code adapted from [pi-claude-code](https://github.com/earendil-works/pi-claude-code). Anthropic API-key connections do not need Claude Code.

- **Install:** install Claude Code on the server, for example with `brew install --cask claude-code` or `npm install -g @anthropic-ai/claude-code`, or set `CLAUDE_PATH`. Settings warns when the server cannot find it.
- **Sign-in:** happens in Settings. Each request runs `claude` with the connection's access token in `CLAUDE_CODE_OAUTH_TOKEN` and the connection's config folder, `$DATA_DIR/claude/<connection id>`. `claude auth login` and `~/.claude` are not used.
- **Environment:** `claude` gets only `PATH`, `HOME`, the temporary folder and locale variables, so server secrets do not reach it.
- **Tools:** Claude Code runs no tools. The model sees the agent's tools, and each tool call returns to the agent.
- **Request content:** `claude` runs in the empty folder `$DATA_DIR/claude/<connection id>/workspace`. The server strips the environment description that Claude Code adds (working directory, git state, platform, shell). Claude Code's billing header, identity line, model name and date stay in the request.
- **Billing:** a turn that Claude Code bills to usage credits instead of the plan fails with an error.

## Plan quota

- **Where:** Settings > Model providers lists the quota windows reported for Claude subscriptions and OpenAI Codex connections. Each shows the percent used and when it resets. If the provider has not returned a reading, the connection does not show a usage percentage.
- **Pace:** a dashed line on each bar marks how much of the window has passed. A bar that reaches past its line is using quota faster than the window allows.
- **Claude extra usage:** shows as Off, or as the amount spent of its limit when it is on.
- **Updates:** every answer through Claude Code updates the windows from Anthropic's response. While the page is open it asks for fresh values every minute; the server then reads Anthropic's usage endpoint, at most every 3 minutes per connection, and waits longer when the endpoint asks it to.
- **Codex updates:** quota uses window readings from Codex responses and the Codex usage endpoint. The regular ChatGPT connection and other providers do not show plan quota.

## Model pools

Agents ask for a model pool, not a model. Pools are listed under Model pools on the same Settings page, and belong to the whole installation.

- **Entries:** a pool has a name and up to 10 entries, with no order. An entry is a model, a thinking level, and either one connection or every connection of a supplier, such as **Any Anthropic connection**.
- **Pairs:** the entries expand to pairs of a connection and a model; a pair that two entries name counts once. A connection must list the model and support the entry's thinking level.
- **Choice:** each agent and each subagent picks one pair at its first model request and keeps it, so the provider's prompt cache stays warm.
  - A pair is near its limit if a quota window applicable to its model is at least 90% used or exhausted. If any pair is not near its limit, leave near-limit pairs out of this choice. Otherwise retain them all, without waiting solely because of the threshold.
  - Among the retained pairs, plan connections with supported quota adapters come first (see [Plan quota](#plan-quota)). Other connections, such as API keys, OpenAI-compatible endpoints and unsupported plans, enter the lottery only when no supported plan remains.
  - Each connection gets tickets equal to its capacity weight multiplied by its remaining quota fraction, divided by `1 + 0.1 × active agents / normalized weight`. The normalized weight is the connection's weight divided by the average weight of distinct connections in this lottery. Draw a connection in proportion to its tickets, then pick one of its retained models uniformly. Extra model entries do not increase a connection's probability.
  - Remaining quota comes from the longest connection-wide window. Equal-length windows use the smallest remaining fraction. Missing readings count as unused; windows whose reset time has passed count as unused. The picker uses stored readings and does not wait for a network pull. If every connection has zero tickets, use capacity weights discounted for load alone.
  - Active agents are distinct agents and subagents that issued a model request on the connection in the preceding hour. Repeated requests count once. Activity on each connection counts separately and expires after an hour.
  - A pick stays when quota, load or capacity weights change. These rules select a new pick; they do not switch after a failed request.
- **Capacity weight:** set a positive relative weight in each connection's add or edit dialog, default 1. Decimals are allowed. At equal quota and proportional load, weights 1, 5 and 10 give probabilities in a 1:5:10 ratio. Scaling all weights equally changes nothing. Weights are not spending limits or concurrency caps, and random draws do not guarantee an exact split for a small batch.
- **Picking again:** an agent picks again when it moves to another pool, or when its pair leaves the pool, for example because the entry or the connection was removed.
- **No available model:** a pool with no pair fails every request, and the Model pools section marks it "No available model".
- **Limits:** agents use the smallest context window and output limit among a pool's pairs, so compaction works whatever pair they picked.
- A pair that two entries name with different thinking levels uses the highest level.
- **Default:** one pool is the default. New agents and the first agent of a new installation use it. A new installation starts with an empty pool named "Default". Use **Make default** in a pool's menu to choose another.
- **Delete:** the default pool and pools that agents use cannot be deleted. Move the agents to another pool first.
- **Rename:** agents refer to a pool by its ID, so a rename keeps them on it. Agent tools take the pool's name.
- **Connections:** removing a connection removes the entries that name it. Supplier entries stay. A pool can be left with no entries.
- A change applies from the next model request, in running sessions too.
- Assistant messages record the connection and model that answered.
