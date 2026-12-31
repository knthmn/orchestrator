---
title: Triggers
description: "Schedules that wake agents with a fixed message or a JavaScript handler, the handler sandbox and its limits."
order: 8
---

# Triggers

Triggers are named, established workflows that wake agents with a message on their desk, such as a daily cleanup or a planned one-off run. For a temporary one-off message to itself, an agent sets a [reminder](reminders.md) instead.

The Triggers page (`/triggers`) lists the scheduled triggers: how often each runs, whom it wakes, its next run, its last run and the result. It shows active and failing triggers first; change the State filter to see paused and done ones. When a trigger wakes several agents, the list names the first and counts the others. The trigger's own page shows all of them and the error of a failed run. The menu of a row pauses, resumes or deletes the trigger.

Result is Delivered, No messages, Skipped or Failed. Delivered means that the message reached the desk, not that the agent finished the work.

A trigger is a `schedule` or a [`webhook`](webhooks.md). Webhooks that belong to no connection are listed under Settings > Integrations > Webhooks. An agent's page shows the triggers that wake it in the Schedule tab.

A trigger's page shows its settings, handler and history. **Edit** opens the form on its own page. Triggers that belong to an agent have no form.

The form offers common schedules such as every weekday or every month, a custom cron expression, a searchable time zone picker and a preview of the next runs. Type the name in plain words; it is saved in lowercase with dashes. Choose the agents to wake from any scope.

**Create paused** saves a handler trigger without starting it, so you can test it first.

The history lists 20 runs per page with their result, duration and error, and can show only failed runs or runs that sent messages. When a trigger is failing, its latest failed run on the page is open.

**Test** runs the handler without waking anyone or saving state. Its web requests are real and can carry the saved secrets. On the trigger page it runs the saved handler. In the form it runs the code, agents and hosts you entered, but uses the saved secrets.

## Definition

- A trigger has a unique **name** (lowercase with dashes), one or more **target** agents, a **schedule**, and either a **fixed message** or a **handler**.
- A person trigger keeps the type it was created with. To switch between a fixed message and a handler, delete the trigger and create a new one; the name can be reused, but history, state and secrets start empty. An agent can switch its own triggers.
- A schedule is a one-off time or a 5-field cron expression with an IANA time zone.
- For one-off runs, pass `at` to `create_trigger` or `update_trigger` as an ISO date-time with `Z` or a UTC offset, such as `2027-03-14T17:00+11:00`. `time_zone` only changes how that time appears. For a delay, use `in_minutes` instead.
- Triggers belong to no scope. There are two kinds:
  - An **agent trigger** is one an agent creates with `create_trigger`. It belongs to that agent, wakes only that agent and moves with it. Only that agent changes it; people and [administrators](administration.md) can view, pause, resume and delete it.
  - A **person trigger** is one a person creates in the dashboard. It belongs to no one, may wake agents of any scope, and only people change it; administrators can also view, pause, resume and delete it. Moving a target agent keeps it as a target.
- Waking an agent gives it no access: its tools still need their own grants.
- An agent trigger's handler gets the secrets it lists that its agent may use. A person trigger's handler gets the secrets granted to the trigger itself. Only people grant secrets to a trigger, from the trigger form or the secret's Access list; administrators cannot. A trigger grant gives no agent access. A fixed-message trigger reads no secrets and cannot receive grants. When an agent switches its own trigger to a fixed message, the trigger stops listing secrets.
- Each run checks the secrets again. For an agent trigger, a listed secret the agent can no longer use is left out and named in the run log, for example `deploy-token left out: no longer granted`, and the trigger page marks it. A person trigger reads the secrets granted to it, so a revoked grant simply stops giving the secret.
- A webhook's shared signing secret is bound to the webhook and exempt from this check.
- Deleting a trigger deletes its [private secrets](#private-secrets), removes its secret grants and logs the removed grants in each secret's history. Integration inbound triggers stay attached to their connection.

## Private secrets

A person trigger with a handler can hold private secrets: values that belong to that trigger only. Add, replace and remove them in the form. Changes apply when you save.

- They do not appear in Settings > Secrets, cannot be granted, and no agent tool reaches them. Agent, integration and fixed-message triggers cannot hold them.
- The handler reads them from `trigger.secrets` by name, like shared secrets. Values follow the [secret rules](secrets.md#secrets-and-access) and are never returned after saving.
- A name is unique within the trigger and cannot match a shared secret granted to it. Saving the trigger or granting the secret fails and names the conflict.
- Private and shared handler secrets together are limited to 20.
- Pausing, renaming, rescheduling and finishing keep them. Removing one, or deleting the trigger, deletes the value. A run that already started finishes with the values it loaded.
- A handler that puts a secret in its returned `state` stores it there. The state is redacted only when shown, and keeps the value after the secret is deleted.

## Delivery

- A trigger message lands on the desk like any other message. The model sees it after a `[message mN from trigger NAME, TIME]` line. The chat shows the trigger as the sender.
- Each message of a run is sent once, even after a crash.
- A missed run fires once when the server is back.
- A recurring trigger skips a run while its last message still waits on a target desk.
- Messages to archived agents are dropped and noted in the run.
- A one-off trigger stays after it delivers, marked done, until it is deleted. A new time (`update_trigger` with `at` or `in_minutes`, or the form) schedules it again. Resuming does not run a done trigger, and a done trigger cannot be paused. A one-off run that fails is not done: Resume runs it again.
- A done trigger keeps its name and its secret grants until it is deleted, so a new trigger cannot take that name. Delete done triggers once they are no longer needed, especially those that hold secrets.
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
- `trigger.secrets` holds the values of the trigger's usable secrets. These values are redacted from its messages, errors, logs and stored webhook responses.

## Sandbox

- Handlers run in a QuickJS WebAssembly sandbox in the server.
- **Limits:** 1 second of CPU, 30 seconds in total, 64 MB of memory.
- **fetch:** HTTPS to the trigger's allowed hosts only, at most 20 requests of up to 5 MB each. Redirects are checked, and one to another port drops the `Authorization` header. For optional reads, `fetch(url, { bestEffort: true })` limits the request to 1.5 seconds and 256 KB and reserves time for the handler to return after a failure.
- **Allowed hosts** are public host names. IP addresses, `localhost` and internal names are refused. A request to a name that resolves to a private, loopback or link-local address fails.
- **Other globals:** `crypto.subtle`, `TextEncoder`, `TextDecoder`, `URL`, `URLSearchParams`, `Headers` and `console.log`.
- No files and no timers.

## Runs

- Each run is stored with its messages, new state, error, and a log of fetches and console lines.
- Runs are kept without a limit.
- When a handler fails, the targets get one message on the first failure after a success.

## Agent tools

- Agents manage their own schedule triggers with `create_trigger`, `update_trigger`, `delete_trigger` and `test_trigger`. They [ask by message](webhooks.md#agent-tools) for webhooks.
- `list_triggers`, `list_trigger_runs`, `get_trigger_run` and `list_webhook_requests` also show person triggers that target the agent, read-only.
- `test_trigger` is a dry run of a schedule trigger that delivers nothing. Agents cannot test webhooks.
- Any agent can set the allowed hosts of its own triggers and list secrets it may use, without your approval.
