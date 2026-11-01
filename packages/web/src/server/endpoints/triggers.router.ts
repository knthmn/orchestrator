import * as z from "zod";

import {
  TriggerCreateInput,
  TriggerDto,
  TriggerListDto,
  TriggerRef,
  TriggerRunDto,
  TriggerRunListDto,
  TriggerRunRef,
  TriggerRunsQuery,
  TriggerTestDto,
  TriggerTestInput,
  TriggerUpdateInput,
} from "@/definitions/trigger.defn";
import type { Cradle } from "@/server/cradle";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import {
  type Trigger,
  toTriggerDto,
  toTriggerRunDto,
} from "@/server/services/TriggerService";

const message = z.object({ message: z.string() });

const triggerErrors = {
  TRIGGER_NOT_FOUND: { status: 404 },
  RUN_NOT_FOUND: { status: 404 },
  NAME_TAKEN: { status: 409 },
  MESSAGE_OR_HANDLER: { status: 400 },
  INVALID_HANDLER: { status: 400, data: message },
  INVALID_SCHEDULE: { status: 400, data: message },
  INVALID_TIME_ZONE: { status: 400 },
  RUN_AT_IN_PAST: { status: 400 },
  AGENT_NOT_FOUND: { status: 404 },
  AGENT_ARCHIVED: { status: 409 },
  SECRET_NOT_FOUND: { status: 404, data: z.object({ key: z.string() }) },
  INVALID_HOST: { status: 400, data: z.object({ host: z.string() }) },
};

const dto = (cradle: Cradle, trigger: Trigger) =>
  toTriggerDto(trigger, (text) => cradle.triggers.redact(text));

export const triggersRouter = {
  list: authenticatedProcedure
    .output(TriggerListDto)
    .handler(async ({ context }) => ({
      triggers: (await context.cradle.triggers.list()).map((trigger) =>
        dto(context.cradle, trigger),
      ),
    })),
  get: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRef)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      dto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.get(input.triggerId),
          errors,
        ),
      ),
    ),
  create: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerCreateInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      dto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.create(input, {
            type: "user",
            userId: context.user.id,
            name: context.user.name || context.user.email,
          }),
          errors,
        ),
      ),
    ),
  update: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerUpdateInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) => {
      const { triggerId, ...changes } = input;
      return dto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.update(triggerId, changes),
          errors,
        ),
      );
    }),
  pause: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRef)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      dto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.pause(input.triggerId),
          errors,
        ),
      ),
    ),
  resume: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRef)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      dto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.resume(input.triggerId),
          errors,
        ),
      ),
    ),
  resetState: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRef)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      dto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.resetState(input.triggerId),
          errors,
        ),
      ),
    ),
  delete: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.triggers.delete(input.triggerId),
        errors,
      );
    }),
  test: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerTestInput)
    .output(TriggerTestDto)
    .handler(async ({ context, input, errors }) => {
      const trigger = unwrapOrThrowORPC(
        await context.cradle.triggers.get(input.triggerId),
        errors,
      );
      return context.cradle.triggers.dryRun(trigger, {
        handler: input.handler,
      });
    }),
  runs: authenticatedProcedure
    .input(TriggerRunsQuery)
    .output(TriggerRunListDto)
    .handler(async ({ context, input }) => ({
      runs: (
        await context.cradle.triggers.runs(input.triggerId, input.limit)
      ).map((run) =>
        toTriggerRunDto(run, (text) => context.cradle.triggers.redact(text)),
      ),
    })),
  run: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRunRef)
    .output(TriggerRunDto)
    .handler(async ({ context, input, errors }) =>
      toTriggerRunDto(
        unwrapOrThrowORPC(
          await context.cradle.triggers.run(input.runId),
          errors,
        ),
        (text) => context.cradle.triggers.redact(text),
      ),
    ),
};
