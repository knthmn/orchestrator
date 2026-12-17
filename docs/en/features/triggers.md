---
title: Triggers
description: "Schedules that wake agents with a fixed message or a JavaScript handler, the handler sandbox and its limits."
order: 8
---

# Triggers

Triggers wake agents with a message on their desk. Manage them under Triggers (`/triggers`). Search by name, purpose or target agent; filter by one or more scopes and states. The table sorts by next run by default and shows the last error for failing triggers. A trigger is a `schedule` or a [`webhook`](webhooks.md).

The form offers schedule presets, a searchable time zone picker and a preview of the next runs. When creating a trigger, its identifier fills from the purpose until edited. For schedules, the purpose is only a naming aid and is not saved. Targets are selected from agents of the chosen scope.

Run history shows the result, duration and error; the first failed run opens by default. Load older runs on demand. **Run test** uses the handler in the editor with saved state, hosts and secrets. It delivers no messages and saves no state.

## Definition

- A trigger has a unique **name** (lowercase with dashes), one or more **target** agents, a **schedule**, and either a **fixed message** or a **handler**.
- A schedule is a one-off time or a 5-field cron expression with an IANA time zone.
- A trigger belongs to one **scope**, set at creation and never changed. Agents create triggers in their own scope. The dashboard defaults to the first scope by name.
- Targets are agents of the trigger's scope. Moving an agent to another scope removes it as a target; a trigger left without targets is paused.
- A handler reads only the secrets its trigger selects that are also granted to the trigger's scope. Each run checks both again; a secret no longer granted to the scope is skipped.
- A generated or recorded signing secret is bound to its trigger without a scope grant. When an agent creates it, it is declared by and granted to that agent only; when a person creates it, it has no grants.

## Delivery

- A trigger message lands on the desk like any other message. The model sees it after a `[message mN from trigger NAME, TIME]` line. The chat and message log show the trigger as the sender.
- Each message of a run is sent once, even after a crash.
- A missed run fires once when the server is back.
- A recurring trigger skips a run while its last message still waits on a target desk.
- Messages to archived agents are dropped and noted in the run.
- A one-off trigger stays after it delivers, marked done, until it is deleted. A new time (`update_trigger` with `at` or `in_minutes`, or the form) schedules it again. Resuming does not run a done trigger, and a done trigger cannot be paused. A one-off run that fails is not done: Resume runs it again.
- A done trigger keeps its name and its secret grants until it is deleted, so a new trigger cannot take that name, and its scope cannot be deleted. Delete done triggers once they are no longer needed, especially those that hold secrets.
- **Deleting** stops the trigger, removes it from the lists and frees its name. Its record and runs stay in the database.
- The scheduler starts with the server. In development, Vite loads the server code on the first request, so schedules start after the first page load.

## Handlers

- A handler is JavaScript: `async function handle(event, trigger)`.
- `event` is `{ type: "schedule", time, scheduledFor }`.
- `trigger` is `{ name, targets, state, secrets }`. `targets` lists the targets' addresses without `#`, for example `9a058e`.
- It returns `{ messages: [{ to?, text }], state? }`.
- `to` is a target's address, with or without `#`, and is optional. Without it, the message goes to every target.
- An empty `messages` list wakes nobody.
- A handler returns at most 100 messages.
- The returned `state` is saved only when the run succeeds.
- `trigger.secrets` holds the values of the secrets granted to the trigger. These values are redacted from its messages, errors and logs.

## Sandbox

- Handlers run in a QuickJS WebAssembly sandbox in the server.
- **Limits:** 1 second of CPU, 30 seconds in total, 64 MB of memory.
- **fetch:** HTTPS to the trigger's allowed hosts only, at most 20 requests of up to 5 MB each. Redirects are checked. For optional reads, `fetch(url, { bestEffort: true })` limits the request to 1.5 seconds and 256 KB and reserves time for the handler to return after a failure.
- **Allowed hosts** are public host names. IP addresses, `localhost` and internal names are refused. A request to a name that resolves to a private, loopback or link-local address fails.
- **Other globals:** `crypto.subtle`, `TextEncoder`, `TextDecoder`, `URL`, `URLSearchParams`, `Headers` and `console.log`.
- No files and no timers.

## Runs

- Each run is stored with its messages, new state, error, and a log of fetches and console lines.
- Runs are kept without a limit.
- When a handler fails, the targets get one message on the first failure after a success.

## Agent tools

- Agents manage the triggers that target them with `create_trigger`, `update_trigger`, `list_triggers`, `delete_trigger`, `test_trigger`, `list_trigger_runs` and `get_trigger_run`.
- `test_trigger` is a dry run that delivers nothing.
- A trigger an agent creates targets only that agent.
- Any agent can set the allowed hosts of its triggers and select raw secrets granted to their scope, without your approval.
