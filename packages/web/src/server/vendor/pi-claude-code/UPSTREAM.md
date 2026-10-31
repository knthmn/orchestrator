# Copied code

Source: [`earendil-works/pi-claude-code`](https://github.com/earendil-works/pi-claude-code) at commit `70abb65`, `src/`. License: MIT (see `LICENSE`).

pi-claude-code is a Pi extension that sends model requests through the Claude Code CLI (`claude -p`). It is not published on npm and its sources need a TypeScript transform, so the app keeps a copy. `server/models/claudeCodeProvider.ts` builds one provider per Anthropic connection on top of it.

## Files

- `billing.ts`
- `claude-cli.ts`
- `env.ts`
- `model-catalog.ts`
- `native-types.ts`
- `stream.ts`
- `transcript.ts`
- `turn-relay.ts`

Not copied: `index.ts` (Pi coding agent glue), `provider.ts` (one account from the process environment), `inert-mcp.mjs` (inlined, see below) and the tests.

## Local changes

- Every file starts with `// @ts-nocheck`. The code compiles under upstream's TypeScript settings, not under this repository's stricter ones (`exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`).
- `claude-cli.ts`: `claude` inherits only `PATH`, `HOME`, `TMPDIR`, `TEMP`, `TMP`, the locale and the Windows path variables from the server (`baseEnvironment`), plus the variables the caller passes. Server secrets never reach it.
- `claude-cli.ts`: the inert MCP server is the string `INERT_MCP_SOURCE`, written to each request's temporary folder. The production build bundles the sources, so a file next to them would not exist.
- `claude-cli.ts`, `billing.ts`: a turn billed to usage credits always fails. The `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS` switch and `usageCreditsAllowed` are removed, and the errors no longer mention Pi.
- `claude-cli.ts`: `INSTALL_HINT` and `LOGIN_HINT` name `CLAUDE_PATH` and the sign-in in Settings instead of `PI_CLAUDE_CODE_COMMAND` and `claude auth login`.
- `turn-relay.ts`: `withoutEnvironmentSections` removes Claude Code's "# Environment" sections (working directory, git state, platform, shell, OS version) from the system prompt, system messages and `<system-reminder>` blocks before each request goes to Anthropic. A non-system message that held only such a section gets the text `[Environment details removed]`. Claude Code has no switch for them: `CLAUDE_CODE_DISABLE_ATTACHMENTS` does not remove them, and `--bare` (`CLAUDE_CODE_SIMPLE`) does but refuses OAuth logins (checked with Claude Code 2.1.309).
- `stream.ts`: `claude` runs in the folder from `PI_CLAUDE_CODE_CWD` when it is set, instead of the server's working directory.
- `claude-cli.ts`: a `bearer:disable` comment on the conversation-hash comparison, which Bearer flags as a timing leak. The loopback-only relay server in `turn-relay.ts`, which Bearer flags as an HTTP server without TLS, is ignored in the repository's `bearer.ignore`.
- `transcript.ts`: with thinking off, models with adaptive thinking get `thinking: {type: "between_tools"}`, because Anthropic rejects `disabled` for them (seen with `claude-sonnet-5` on 2026-10-31).

## Updating

1. Copy the files above from the new upstream commit, and the content of `inert-mcp.mjs` into `INERT_MCP_SOURCE`.
2. Apply the local changes again.
3. Update the commit at the top of this file.
4. Run `vp check`, `vp test`, and one Test of an Anthropic connection in Settings with a real account.
