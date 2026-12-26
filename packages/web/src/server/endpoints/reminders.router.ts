import * as z from "zod";

import {
  ReminderListDto,
  ReminderListQuery,
  ReminderRef,
} from "@/definitions/reminder.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { toReminderDto } from "@/server/services/ReminderService";

const reminderErrors = {
  REMINDER_NOT_FOUND: { status: 404 },
  REMINDER_DELIVERED: { status: 409 },
};

export const remindersRouter = {
  list: authenticatedProcedure
    .input(ReminderListQuery)
    .output(ReminderListDto)
    .handler(async ({ context, input }) => ({
      reminders: (await context.cradle.reminders.list(input.agentId)).map(
        (reminder) =>
          toReminderDto(reminder, (text) =>
            context.cradle.secrets.redactor.redact(text),
          ),
      ),
    })),
  cancel: authenticatedProcedure
    .errors(reminderErrors)
    .input(ReminderRef)
    .output(z.void())
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.reminders.cancel(input.reminderId),
        errors,
      );
    }),
};
