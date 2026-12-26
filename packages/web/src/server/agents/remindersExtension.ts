import { randomUUID } from "node:crypto";

import {
  defineExtension,
  defineTool,
  type Extension,
  section,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";

import {
  CANCEL_REMINDER_TOOL,
  LIST_REMINDERS_TOOL,
  REMIND_ME_TOOL,
  REMINDER_MAX_DAYS,
  REMINDER_MAX_MINUTES,
  REMINDER_MESSAGE_MAX_LENGTH,
} from "@/definitions/reminder.defn";
import type { Cradle } from "@/server/cradle";
import {
  type ReminderRow,
  reminderTime,
  type ReminderTimeError,
} from "@/server/services/ReminderService";

import { sessionAgent } from "./sessionAgent";
import { failure, json, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "reminders">;

const GUIDE = `## Reminders
A reminder is a one-off message to yourself. Set one with ${REMIND_ME_TOOL} to continue or check something later. It arrives on your desk once and starts with "[message mN from reminder, TIME]". You may not remember why you set it, so write its message as a complete instruction.
${LIST_REMINDERS_TOOL} shows your pending reminders and ${CANCEL_REMINDER_TOOL} cancels one. To change a reminder, cancel it and set a new one. People see your pending reminders on your page and can cancel them. For an established workflow with a name, or anything that recurs or needs a handler, create a trigger instead.`;

const NOT_A_DESK = "This session is not an agent's desk.";

export function createRemindersExtension(deps: Deps): Extension {
  const remindMe = defineTool({
    name: REMIND_ME_TOOL,
    description:
      "Set a one-off reminder for yourself: a message that arrives on your desk once at the given time. Give exactly one of at and in_minutes. Returns the exact time that was set.",
    parameters: Type.Object({
      message: Type.String({
        minLength: 1,
        maxLength: REMINDER_MESSAGE_MAX_LENGTH,
        description:
          "What to do then, as a complete instruction to your later self.",
      }),
      at: Type.Optional(
        Type.String({
          description:
            "The time as an ISO date-time with Z or a UTC offset, such as 2027-03-14T17:00:00+11:00.",
        }),
      ),
      in_minutes: Type.Optional(
        Type.Number({
          minimum: 1,
          maximum: REMINDER_MAX_MINUTES,
          description: `The time as minutes from now, at most ${String(REMINDER_MAX_MINUTES)} (${String(REMINDER_MAX_DAYS)} days).`,
        }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await sessionAgent(deps.agents, api, context);
      if (agent === undefined) return failure(NOT_A_DESK);
      const message = args.message.trim();
      if (message === "") return failure("The message is empty.");
      const id = await api.memo("reminderId", randomUUID(), context);
      const now = new Date(
        await api.memo("now", new Date().toISOString(), context),
      );
      const dueAt = reminderTime(
        { at: args.at, inMinutes: args.in_minutes },
        now,
      );
      if (dueAt.isErr()) return failure(timeProblem(dueAt.error, now));
      return json(
        summary(
          await deps.reminders.create({
            id,
            agentId: agent.id,
            message,
            dueAt: dueAt.value,
          }),
        ),
      );
    },
  });

  const listReminders = defineTool({
    name: LIST_REMINDERS_TOOL,
    description:
      "List your pending reminders, soonest first: ID, exact time and message. Delivered and cancelled reminders are left out.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agent = await sessionAgent(deps.agents, api, context);
      if (agent === undefined) return failure(NOT_A_DESK);
      const reminders = await deps.reminders.list(agent.id);
      return reminders.length === 0
        ? text("You have no pending reminders.")
        : json(reminders.map(summary));
    },
  });

  const cancelReminder = defineTool({
    name: CANCEL_REMINDER_TOOL,
    description:
      "Cancel one of your pending reminders, so it is not delivered. A reminder whose message is already on your desk can no longer be cancelled.",
    parameters: Type.Object({
      id: Type.String({
        description: `The reminder's ID, from ${REMIND_ME_TOOL} or ${LIST_REMINDERS_TOOL}.`,
      }),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await sessionAgent(deps.agents, api, context);
      if (agent === undefined) return failure(NOT_A_DESK);
      const cancelled = await deps.reminders.cancel(args.id.trim(), {
        agentId: agent.id,
      });
      if (cancelled.isOk()) return text("Cancelled.");
      return failure(
        cancelled.error.type === "REMINDER_DELIVERED"
          ? "This reminder was already delivered to your desk, so it can no longer be cancelled."
          : `You have no reminder with that ID. Use ${LIST_REMINDERS_TOOL} to see yours.`,
      );
    },
  });

  return defineExtension({
    name: "reminders",
    sections: [section("reminders", () => GUIDE)],
    tools: [remindMe, listReminders, cancelReminder],
  });
}

function summary(reminder: ReminderRow) {
  return {
    id: reminder.id,
    at: reminder.dueAt.toISOString(),
    message: reminder.message,
  };
}

function timeProblem(error: ReminderTimeError, now: Date): string {
  switch (error.type) {
    case "ONE_TIME_REQUIRED":
      return "Give exactly one of at and in_minutes.";
    case "INVALID_TIME":
      return "at must be an existing date and time in ISO format with Z or a UTC offset, such as 2027-03-14T17:00:00+11:00.";
    case "TIME_IN_PAST":
      return `The time is in the past. It is now ${now.toISOString()}. Give a later time.`;
    case "TIME_TOO_FAR":
      return `The time is more than ${String(REMINDER_MAX_DAYS)} days ahead. It is now ${now.toISOString()}. Give an earlier time.`;
  }
}
