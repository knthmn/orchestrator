import { randomBytes, randomUUID } from "node:crypto";

import type { Context } from "@earendil-works/chord";
import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  type Extension,
  section,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";

import {
  HANDLER_CPU_LIMIT_MS,
  HANDLER_FETCH_BODY_MAX_BYTES,
  HANDLER_FETCH_MAX,
  HANDLER_MEMORY_LIMIT_BYTES,
  HANDLER_MESSAGES_MAX,
  HANDLER_WALL_LIMIT_MS,
  TRIGGER_HANDLER_MAX_LENGTH,
  TRIGGER_HOSTS_MAX,
  TRIGGER_MESSAGE_MAX_LENGTH,
  TRIGGER_NAME_MAX_LENGTH,
  TRIGGER_NAME_PATTERN,
  TRIGGER_SECRETS_MAX,
  TRIGGER_STATE_MAX_BYTES,
  type TriggerSchedule,
} from "@/definitions/trigger.defn";
import type { Cradle } from "@/server/cradle";
import type { AgentRow, AgentService } from "@/server/services/AgentService";
import {
  type Trigger,
  type TriggerError,
  type TriggerInput,
  type TriggerService,
  toTriggerRunDto,
  triggerSummary,
} from "@/server/services/TriggerService";

import { sessionAgent } from "./sessionAgent";
import { failure, json, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "triggers">;

const GUIDE = `## Triggers
Triggers wake you later with a message on your desk. Messages from a trigger start with "[trigger NAME]". You manage the triggers that target you with create_trigger, update_trigger, list_triggers, delete_trigger, test_trigger, list_trigger_runs and get_trigger_run.
A trigger runs on a schedule: a one-off time (at, or in_minutes) or a 5-field cron expression with a time zone (UTC by default). It sends either a fixed message, or the messages that its handler returns.
You may not remember why you set a trigger, so write its message as a complete instruction.
A handler is JavaScript that defines \`async function handle(event, trigger)\`:
- event: { type: "schedule", time, scheduledFor } (ISO times)
- trigger: { name, targets (agent slugs), state (from the last successful run, or null), secrets (key to value, for the secrets granted to the trigger) }
- return { messages: [{ to?, text }], state? }. \`to\` is a target's slug; without it the message goes to every target. An empty list wakes nobody. state is saved only when the run succeeds; leave it out to keep the old one. JSON up to ${String(TRIGGER_STATE_MAX_BYTES / 1024)} KB.
- fetch() works only for https URLs on the trigger's allowed_hosts, at most ${String(HANDLER_FETCH_MAX)} per run, responses up to ${String(HANDLER_FETCH_BODY_MAX_BYTES / 1024 / 1024)} MB. At most ${String(HANDLER_MESSAGES_MAX)} messages per run. Also crypto.subtle, TextEncoder, TextDecoder, URL, URLSearchParams, Headers and console.log (kept in the run log). No timers and no files.
- A run has ${String(HANDLER_CPU_LIMIT_MS / 1000)} second of CPU, ${String(HANDLER_WALL_LIMIT_MS / 1000)} seconds in total and ${String(HANDLER_MEMORY_LIMIT_BYTES / 1024 / 1024)} MB of memory.
When a handler fails, you get one message on the first failure after a success. Use get_trigger_run to read the error and the log, test_trigger to try a fix, and update_trigger to save it.`;

const nameParameter = Type.String({
  maxLength: TRIGGER_NAME_MAX_LENGTH,
  pattern: TRIGGER_NAME_PATTERN.source,
  description:
    "The trigger's name: lowercase letters, digits and dashes, such as notion-comments.",
});

const scheduleParameters = {
  at: Type.Optional(
    Type.String({
      description:
        "A one-off time as an ISO date-time with a time zone offset, such as 2026-03-14T17:00:00+11:00.",
    }),
  ),
  in_minutes: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 60 * 24 * 366,
      description: "A one-off time this many minutes from now.",
    }),
  ),
  cron: Type.Optional(
    Type.String({
      description:
        "A recurring 5-field cron expression: minute, hour, day of month, month, day of week. Such as 0 9 * * 1-5.",
    }),
  ),
  time_zone: Type.Optional(
    Type.String({
      description:
        "The IANA time zone of the schedule, such as Australia/Sydney. For cron it decides the hours; for one-off times it is how the time is shown. Default: UTC.",
    }),
  ),
};

const contentParameters = {
  message: Type.Optional(
    Type.String({
      maxLength: TRIGGER_MESSAGE_MAX_LENGTH,
      description: "The fixed message to send. Give either message or handler.",
    }),
  ),
  handler: Type.Optional(
    Type.String({
      maxLength: TRIGGER_HANDLER_MAX_LENGTH,
      description:
        "JavaScript that defines async function handle(event, trigger). Give either message or handler.",
    }),
  ),
  allowed_hosts: Type.Optional(
    Type.Array(Type.String(), {
      maxItems: TRIGGER_HOSTS_MAX,
      description: "Host names the handler may fetch, such as api.github.com.",
    }),
  ),
  secrets: Type.Optional(
    Type.Array(Type.String(), {
      maxItems: TRIGGER_SECRETS_MAX,
      description: "Keys of the secrets the handler may read.",
    }),
  ),
};

export function createTriggersExtension(deps: Deps): Extension {
  const agents = (): AgentService => deps.agents;
  const triggers = (): TriggerService => deps.triggers;

  const self = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | undefined> => {
    return sessionAgent(agents(), read, context);
  };

  const own = async (
    api: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
    name: string,
  ): Promise<{ agent: AgentRow; trigger: Trigger } | ToolExecutionResult> => {
    const agent = await self(api, context);
    if (agent === undefined)
      return failure("This session is not an agent's desk.");
    const trigger = await triggers().getByName(name);
    if (
      trigger.isErr() ||
      !trigger.value.targets.some((target) => target.id === agent.id)
    ) {
      return failure(
        `You have no trigger named ${name}. Use list_triggers to see yours.`,
      );
    }
    return { agent, trigger: trigger.value };
  };

  const guide = section("triggers", () => GUIDE);

  const createTrigger = defineTool({
    name: "create_trigger",
    description:
      "Create a trigger that wakes you: a one-off reminder (at or in_minutes) or a recurring cron schedule, with a fixed message or a handler. You are its target.",
    parameters: Type.Object({
      name: Type.Optional(nameParameter),
      ...scheduleParameters,
      ...contentParameters,
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await self(api, context);
      if (agent === undefined) {
        return failure("This session is not an agent's desk.");
      }
      const id = await api.memo("triggerId", randomUUID(), context);
      const now = new Date(
        await api.memo("now", new Date().toISOString(), context),
      );
      const defaultName = await api.memo(
        "name",
        `reminder-${randomBytes(2).toString("hex")}`,
        context,
      );
      const schedule = scheduleFrom(args, now);
      if (typeof schedule === "string") return failure(schedule);
      if (schedule === undefined) {
        return failure("Give a schedule: at, in_minutes or cron.");
      }
      const created = await triggers().create(
        {
          name: args.name ?? defaultName,
          schedule,
          targetIds: [agent.id],
          message: args.message ?? null,
          handler: args.handler ?? null,
          allowedHosts: args.allowed_hosts ?? [],
          secretKeys: args.secrets ?? [],
        },
        { type: "agent", agentId: agent.id },
        { id, now },
      );
      return created.isOk()
        ? json(triggerSummary(created.value))
        : triggerFailure(created.error);
    },
  });

  const updateTrigger = defineTool({
    name: "update_trigger",
    description:
      "Change a trigger that targets you. Fields you leave out stay as they are. A new message replaces the handler and a new handler replaces the message. allowed_hosts and secrets replace the current lists.",
    parameters: Type.Object({
      name: nameParameter,
      new_name: Type.Optional(nameParameter),
      ...scheduleParameters,
      ...contentParameters,
      paused: Type.Optional(
        Type.Boolean({
          description: "true pauses the trigger, false resumes it.",
        }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const found = await own(api, context, args.name);
      if (!("trigger" in found)) return found;
      const now = new Date(
        await api.memo("now", new Date().toISOString(), context),
      );
      const schedule = scheduleFrom(args, now, found.trigger.schedule);
      if (typeof schedule === "string") return failure(schedule);
      const changes: Partial<TriggerInput> = {
        ...(args.new_name === undefined ? {} : { name: args.new_name }),
        ...(schedule === undefined ? {} : { schedule }),
        ...(args.message === undefined ? {} : { message: args.message }),
        ...(args.handler === undefined ? {} : { handler: args.handler }),
        ...(args.allowed_hosts === undefined
          ? {}
          : { allowedHosts: args.allowed_hosts }),
        ...(args.secrets === undefined ? {} : { secretKeys: args.secrets }),
      };
      const id = found.trigger.id;
      let updated = await triggers().update(id, changes, { now });
      if (updated.isOk() && args.paused !== undefined) {
        updated = args.paused
          ? await triggers().pause(id)
          : await triggers().resume(id, now);
      }
      return updated.isOk()
        ? json(triggerSummary(updated.value))
        : triggerFailure(updated.error);
    },
  });

  const listTriggers = defineTool({
    name: "list_triggers",
    description:
      "List the triggers that target you, with their rule, next run, state and last run.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agent = await self(api, context);
      if (agent === undefined) {
        return failure("This session is not an agent's desk.");
      }
      const list = await triggers().list({ targetAgentId: agent.id });
      return list.length === 0
        ? text("No triggers target you.")
        : json(list.map(triggerSummary));
    },
  });

  const deleteTrigger = defineTool({
    name: "delete_trigger",
    description:
      "Delete a trigger that targets you. It stops running and its name becomes free; its record and runs are kept.",
    parameters: Type.Object({ name: nameParameter }),
    replay: "safe",
    execute: async (args, api, context) => {
      const found = await own(api, context, args.name);
      if (!("trigger" in found)) return found;
      await triggers().delete(found.trigger.id);
      return text(`Deleted ${args.name}.`);
    },
  });

  const testTrigger = defineTool({
    name: "test_trigger",
    description:
      "Run a trigger's handler now without delivering its messages or saving its state, and return the messages, the new state and the log. Give handler to try code before you save it.",
    parameters: Type.Object({
      name: nameParameter,
      handler: Type.Optional(
        Type.String({ maxLength: TRIGGER_HANDLER_MAX_LENGTH }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const found = await own(api, context, args.name);
      if (!("trigger" in found)) return found;
      const result = await triggers().dryRun(found.trigger, {
        handler: args.handler,
      });
      return json(result);
    },
  });

  const listRuns = defineTool({
    name: "list_trigger_runs",
    description:
      "List the latest runs of a trigger that targets you, newest first: status, time, error and message count.",
    parameters: Type.Object({
      name: nameParameter,
      limit: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const found = await own(api, context, args.name);
      if (!("trigger" in found)) return found;
      const runs = await triggers().runs(found.trigger.id, args.limit ?? 10);
      return json(
        runs.map((run) => ({
          id: run.id,
          status: run.status,
          startedAt: run.startedAt.toISOString(),
          error: run.error,
          messages: run.messages.length,
        })),
      );
    },
  });

  const getRun = defineTool({
    name: "get_trigger_run",
    description:
      "Read one run of a trigger that targets you: its event, messages, new state, error and log of fetches and console lines.",
    parameters: Type.Object({ id: Type.String() }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await self(api, context);
      if (agent === undefined) {
        return failure("This session is not an agent's desk.");
      }
      const run = await triggers().run(args.id);
      if (run.isErr()) return failure("No run has that ID.");
      const trigger = await triggers().get(run.value.triggerId);
      if (
        trigger.isErr() ||
        !trigger.value.targets.some((target) => target.id === agent.id)
      ) {
        return failure("No run has that ID.");
      }
      return json(
        toTriggerRunDto(run.value, (value) => triggers().redact(value)),
      );
    },
  });

  return defineExtension({
    name: "triggers",
    sections: [guide],
    tools: [
      createTrigger,
      updateTrigger,
      listTriggers,
      deleteTrigger,
      testTrigger,
      listRuns,
      getRun,
    ],
  });
}

function scheduleFrom(
  args: {
    at?: string | undefined;
    in_minutes?: number | undefined;
    cron?: string | undefined;
    time_zone?: string | undefined;
  },
  now: Date,
  current?: TriggerSchedule,
): TriggerSchedule | string | undefined {
  const given = [args.at, args.in_minutes, args.cron].filter(
    (value) => value !== undefined,
  ).length;
  if (given > 1) return "Give only one of at, in_minutes and cron.";
  if (args.at !== undefined) {
    const runAt = new Date(args.at);
    if (Number.isNaN(runAt.getTime())) {
      return "at must be an ISO date-time, such as 2026-03-14T17:00:00+11:00.";
    }
    return {
      type: "once",
      runAt: runAt.toISOString(),
      timeZone: args.time_zone ?? "UTC",
    };
  }
  if (args.in_minutes !== undefined) {
    return {
      type: "once",
      runAt: new Date(now.getTime() + args.in_minutes * 60_000).toISOString(),
      timeZone: args.time_zone ?? "UTC",
    };
  }
  if (args.cron !== undefined) {
    return {
      type: "cron",
      cron: args.cron.trim(),
      timeZone:
        args.time_zone ?? (current?.type === "cron" ? current.timeZone : "UTC"),
    };
  }
  if (args.time_zone !== undefined && current?.type === "cron") {
    return { ...current, timeZone: args.time_zone };
  }
  return undefined;
}

function triggerFailure(error: TriggerError): ToolExecutionResult {
  switch (error.type) {
    case "TRIGGER_NOT_FOUND":
      return failure("The trigger does not exist.");
    case "NAME_TAKEN":
      return failure("Another trigger already has that name.");
    case "MESSAGE_OR_HANDLER":
      return failure("Give either a message or a handler, not both.");
    case "INVALID_HANDLER":
      return failure(`The handler does not load: ${error.data.message}`);
    case "INVALID_SCHEDULE":
      return failure(`The schedule is not valid: ${error.data.message}`);
    case "INVALID_TIME_ZONE":
      return failure("Use an IANA time zone, such as Australia/Sydney or UTC.");
    case "RUN_AT_IN_PAST":
      return failure("The time is in the past. Give a later time.");
    case "AGENT_NOT_FOUND":
      return failure("A target agent does not exist.");
    case "AGENT_ARCHIVED":
      return failure("A target agent is archived.");
    case "SECRET_NOT_FOUND":
      return failure(
        `No secret has the key ${error.data.key}. Check the key with the user or the lead.`,
      );
    case "RUN_NOT_FOUND":
      return failure("No run has that ID.");
    case "INVALID_HOST":
      return failure(
        `${error.data.host} is not an allowed host. Give a public host name such as api.github.com, without a scheme, path, IP address or internal name.`,
      );
  }
}
