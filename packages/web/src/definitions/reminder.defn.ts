import * as z from "zod";

import { AgentId } from "@/definitions/agent.defn";
import { AGENT_MESSAGE_MAX_LENGTH } from "@/definitions/agentSession.defn";

export const REMIND_ME_TOOL = "remind_me";
export const LIST_REMINDERS_TOOL = "list_reminders";
export const CANCEL_REMINDER_TOOL = "cancel_reminder";

export const REMINDER_MESSAGE_MAX_LENGTH = AGENT_MESSAGE_MAX_LENGTH;
export const REMINDER_MAX_DAYS = 366;
export const REMINDER_MAX_MINUTES = REMINDER_MAX_DAYS * 24 * 60;

export const ReminderId = z.uuid();
export type ReminderId = z.infer<typeof ReminderId>;

export const ReminderDto = z.object({
  id: ReminderId,
  message: z.string(),
  dueAt: z.date(),
});
export type ReminderDto = z.infer<typeof ReminderDto>;

export const ReminderListQuery = z.object({ agentId: AgentId });
export type ReminderListQuery = z.infer<typeof ReminderListQuery>;

export const ReminderListDto = z.object({ reminders: z.array(ReminderDto) });
export type ReminderListDto = z.infer<typeof ReminderListDto>;

export const ReminderRef = z.object({ reminderId: ReminderId });
export type ReminderRef = z.infer<typeof ReminderRef>;
