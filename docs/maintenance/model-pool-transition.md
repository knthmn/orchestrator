# Repair Stored Model-Pool References

This maintenance operation converts persisted model-tier selectors to explicit model-pool IDs. It does not run during normal requests and does not add a tier alias to model routing.

## Preconditions

- Pause scheduling and obtain exclusive storage ownership for every session being repaired. Keep those locks through preflight and application.
- Supply an explicit previous-selector-to-pool-UUID mapping from verified migration provenance. Do not infer it from current pool names or the default pool: users can rename or edit pools.
- Verify every target pool still exists and retains the intended connection/model/thinking selection. The helper validates UUID syntax, not external provenance or pool contents.
- Take a recoverable backup through the host's normal procedure. Do not print document values, transcripts or credentials.

## Operation

Use `createSession(storage)`, not a running Harness. The public maintenance helpers are `inspectModelPoolTransition` and `applyModelPoolTransition` in `server/agents/modelPoolTransition`.

1. Inspect every session with the same verified mapping before applying changes to any session. Inspection reconstructs current document values through the durable API, including stored deltas, and writes nothing.
2. Stop if a selector is unmapped, malformed state is found, or a live task retains a previous selection. For live model-issued tool tasks, inspection follows the assistant-entry and call-ID reference, including old subagent and agent-creation arguments that are not embedded in the task itself. Unrelated selected calls remain eligible even when another historical call in the same entry used a previous selector. Such tasks need a separate versioned task transition; they must not silently resume with a different model.
3. Apply the transition. One atomic durable commit per session updates subagent registry entries and uses `configure` to replace root and child model references. Tools, instructions, reported entries, provider session IDs and other configuration remain unchanged.
4. Inspect again. Both reported counts must be zero. Repeating application is a no-op, so an interrupted multi-session operation can resume with the same mapping.
5. Close maintenance sessions and release storage ownership before resuming normal workers.

## Build and Command

After the normal server build, run `vp build --config maintenance.vite.config.ts` from `packages/web`. This creates `.output/server/maintenance/model-pool-transition.mjs`. Retain the complete maintenance output directory, including its generated chunks, inside the matching server image alongside its pinned runtime dependencies; verify execution in the exact target image before activation. Building the normal server again can replace its output directory, so build maintenance last.

The host supplies `DATABASE_URL` through the process environment, never an argument. Commands are:

```sh
node <built-entry> verify
node <built-entry> inspect --mapping-file <private-json> --quiesced
node <built-entry> apply --mapping-file <private-json> --quiesced
```

`verify` loads initialized command dependencies without opening a database or reading a mapping. CI requires this successful response from isolated server output and verifies that removing a generated chunk fails.

`--quiesced` acknowledges the host's responsibility to stop worker admission for the entire operation. The command acquires every existing durable-session advisory lock, refuses owned sessions, and checks that the session inventory stayed stable while acquiring locks. These checks do not prove that a running server cannot create a new session later; the host must enforce quiescence. All durable reads and writes use the advisory-lock-owning connection; losing it fences the opened stores and aborts its database transaction. Inspection neither increments session epochs nor changes document revisions. Application preflights all sessions first, then commits each session independently. A crash or failure after some commits does not roll back earlier sessions; rerun with the same verified mapping before releasing quiescence.

Output is aggregate JSON counts only. Failures return a generic error code and nonzero exit status, without registry, task, prompt or credential bodies. Detailed diagnosis must use a private, reviewed inspection procedure rather than enabling payload logging.

The mapping is a string-keyed object such as `{"previous-selector":"11111111-1111-4111-8111-111111111111"}`, canonicalized to lowercase and validated for existing target UUIDs and converted to a `ReadonlyMap<string, string>` by the command. Keep installation-specific mapping files outside the repository. Both helpers return only the number of subagents and conversation model references requiring repair.

## History and Model Identity

The operation appends durable changes rather than rewriting stored history. Historical `pi.agent` snapshots intentionally retain their previous model reference. The app's normal compaction does not fork old conversations. If a host explicitly creates a fork at a pre-transition entry, inspect and repair that fork before scheduling it; its historical model can still be a tier reference.

Existing children retain the same provider-session identity. Their new pool reference continues the previous concrete connection/model only when the verified target pool preserves that selection. Pools may subsequently change under normal configuration rules; this operation does not freeze pool contents or force a new random pick.
