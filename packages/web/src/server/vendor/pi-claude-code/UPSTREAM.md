# Copied code

Source: [`earendil-works/pi-claude-code`](https://github.com/earendil-works/pi-claude-code) at commit `d5b5e04`, `src/`. License: MIT (see `LICENSE`).

pi-claude-code sends pi-ai model requests through the Claude Code CLI (`claude -p`). The app builds one provider per Anthropic connection with `claudeCodeProvider()` from `factory.ts`, in `server/models/claudeCodeProvider.ts`. App behavior is set there through options, not by changing these files.

Keep these files as close to upstream as possible. Make only the changes listed below.

## Files

- `billing.ts`
- `claude-cli.ts`
- `env.ts`
- `factory.ts`
- `inert-mcp.ts`
- `model-catalog.ts`
- `native-types.ts`
- `request-filters.ts`
- `stream.ts`
- `transcript.ts`
- `turn-relay.ts`

Not copied: `index.ts` and `provider.ts` (pi coding agent glue) and the tests.

## Local changes

- Sources compile under `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUncheckedIndexedAccess` and `noImplicitOverride`, without `@ts-nocheck`.
- `request-filters.ts` (new): `withoutUserEmailContext` removes the "# userEmail" section Claude Code adds when signed in with `claude auth login`; `withoutEnvironmentSections` removes "# Environment" and "# Environment update" sections. They read the system prompt, text blocks and the reminders at the end of tool results.
- `turn-relay.ts`: records `originalRequestBody` after the request filters. `transformRequest` gets the unfiltered request, because it matches the request to the history, and its result is filtered before it is forwarded. `claude-cli.ts` filters stored `initialSystemMessages` before returning them, so filtered text is not stored.
- `factory.ts` (new): `claudeCodeProvider()` builds a pi-ai provider that passes the request OAuth token in `CLAUDE_CODE_OAUTH_TOKEN`, sets `CLAUDE_CONFIG_DIR`, runs `claude` in an empty folder (default `<configDir>/workspace`, mode 0700), passes only `inheritedEnvironment()`, applies both filters and refuses usage credits. `anthropicSubscriptionOAuth()` returns pi-ai Anthropic sign-in without its API-key method.
- `claude-cli.ts`: `inheritedEnvironment()` allowlist; options `baseEnv`, `requestFilters`, `allowUsageCredits` and `hints` (install and login texts); the inert MCP server is the string `INERT_MCP_SOURCE` (`inert-mcp.ts`) written to each request temp folder, replacing `inert-mcp.mjs`; the history hash is compared in constant time. After a thinking-only answer, discard the warm process: it can merge the next user message with the previous one, while fresh replay preserves the signed thinking boundary.
- `claude-cli.ts`: `discoverClaudeModels()` uses the caller's environment and workspace. It sends an initialize control request and a `shouldQuery: false` frame, bounds the response size and time, and distinguishes an empty list from missing discovery support. CLI diagnostics are not returned to the app.
- `factory.ts`, `stream.ts`, `transcript.ts`: a provider can take a saved catalog with connection-specific CLI routes, effort levels and thinking and tool capabilities. Its stream uses those routes rather than the bundled alias maps. Without a saved catalog it uses the bundled models and routing behavior.
- `model-catalog.ts`: the fallback catalog is the model list Claude Code 2.1.309 reports, so model IDs saved earlier keep resolving. `getBundledClaudeCatalogRoutes()` exposes their routes for connections that retain a referenced bundled definition.
- `billing.ts`, `inert-mcp.ts`, `claude-cli.ts`: texts no longer name Pi.
- `turn-relay.ts`, `claude-cli.ts`, `stream.ts`: the relay keeps the `anthropic-ratelimit-unified-*` headers of the last upstream response, `runClaudeRequest` passes them to the new `onQuotaHeaders` option, also when the turn fails, and `streamClaudeCode()` stores them in a `claude-code.quota-headers` diagnostic for the app's quota adapter.
- `transcript.ts`: `prepareFrames` and `prepareNativeTranscript` leave out of the replay an assistant message that Claude Code drops: text blocks that are all blank or `(no content)`, even alongside signed thinking, or a turn with neither text nor signed thinking. Tool calls are always kept. The user messages around it merge, as Claude Code merges them (upstream issue #30). The next turn after such an answer replays in a new Claude Code process, since the kept process holds the dropped answer. Replay uses the same blank-text check as the desk and message log.

## Updating

1. Three-way merge each copied file: the old upstream commit as base, these files as ours, the new upstream `src/` as theirs (`git merge-file`). Keep only the changes listed above.
2. Update the commit at the top of this file.
3. Run `vp check`, `vp test`, and one Test of an Anthropic connection in Settings with a real account.
