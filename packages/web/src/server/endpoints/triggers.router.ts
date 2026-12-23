import * as z from "zod";

import {
  TRIGGER_HISTORY_PAGE_SIZE,
  TriggerCreateInput,
  TriggerDto,
  TriggerHistoryDto,
  TriggerHistoryQuery,
  TriggerListDto,
  TriggerRef,
  TriggerRunDto,
  TriggerRunRef,
  TriggerTestDto,
  TriggerTestInput,
  TriggerUpdateInput,
  WebhookRequestDto,
} from "@/definitions/trigger.defn";
import type { Cradle } from "@/server/cradle";
import {
  authenticatedProcedure,
  credentialProcedure,
  personActor,
} from "@/server/endpoints/procedure";
import { handlerSecretsErrors } from "@/server/endpoints/secrets.router";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import {
  type Trigger,
  toTriggerDto,
  toTriggerRunDto,
} from "@/server/services/TriggerService";
import {
  toHandlerRequest,
  type WebhookRequestWithRun,
} from "@/server/services/WebhookService";
import type { HandlerRequest } from "@/server/triggers/handlerSandbox";
import { requestBodyText } from "@/server/triggers/webhookFormat";
import { sharedEnv } from "@/shared-env";

const message = z.object({ message: z.string() });

export const triggerErrors = {
  TRIGGER_NOT_FOUND: { status: 404 },
  RUN_NOT_FOUND: { status: 404 },
  TRIGGER_DONE: { status: 409 },
  NAME_TAKEN: { status: 409 },
  MESSAGE_OR_HANDLER: { status: 400 },
  INVALID_HANDLER: { status: 400, data: message },
  INVALID_SCHEDULE: { status: 400, data: message },
  INVALID_TIME_ZONE: { status: 400 },
  RUN_AT_IN_PAST: { status: 400 },
  AGENT_NOT_FOUND: { status: 404 },
  AGENT_ARCHIVED: { status: 409 },
  OWNED_BY_AGENT: { status: 403 },
  SECRET_NOT_FOUND: { status: 404, data: z.object({ key: z.string() }) },
  SECRET_NOT_GRANTED: { status: 403, data: z.object({ key: z.string() }) },
  SECRET_KEY_TAKEN: { status: 409, data: z.object({ key: z.string() }) },
  INVALID_HOST: { status: 400, data: z.object({ host: z.string() }) },
  HANDLER_REQUIRED: { status: 400 },
  INVALID_WEBHOOK: { status: 400, data: message },
  TOO_MANY_WEBHOOKS: { status: 409 },
  INVALID_SECRET_VALUE: { status: 400 },
  REQUEST_NOT_FOUND: { status: 404 },
  TYPE_FIXED: { status: 409 },
  PRIVATE_SECRETS_NOT_ALLOWED: { status: 400 },
  SIGNING_CHOICE_REQUIRED: { status: 400 },
  SIGNING_KEY_AS_SECRET: { status: 400, data: z.object({ key: z.string() }) },
  PROPOSAL_NOT_FOUND: { status: 404 },
  PROPOSAL_DECIDED: { status: 409 },
  PROPOSAL_CHANGED: { status: 409 },
  PROPOSAL_OUTDATED: { status: 409 },
  SECRET_VALUE_REQUIRED: { status: 400, data: z.object({ key: z.string() }) },
  ...handlerSecretsErrors,
};

export const triggerDto = (cradle: Cradle, trigger: Trigger) =>
  toTriggerDto(
    trigger,
    (text) => cradle.triggers.redact(text),
    sharedEnv.ORIGIN,
  );

const requestDto = (
  cradle: Cradle,
  request: WebhookRequestWithRun,
): WebhookRequestDto => {
  const body = requestBodyText(new Uint8Array(request.body));
  return {
    id: request.id,
    receivedAt: request.receivedAt,
    method: request.method,
    query: request.query,
    headers: request.headers.map(([name, value]) => [
      name,
      cradle.triggers.redact(value),
    ]),
    bodySize: request.bodySize,
    bodyText: cradle.triggers.redact(body.text),
    bodyCut: body.cut,
    runStatus: request.runStatus,
    runId: request.runId,
  };
};

export const triggersRouter = {
  list: authenticatedProcedure
    .output(TriggerListDto)
    .handler(async ({ context }) => ({
      triggers: (await context.cradle.triggers.list()).map((trigger) =>
        triggerDto(context.cradle, trigger),
      ),
    })),
  get: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRef)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      triggerDto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.get(input.triggerId),
          errors,
        ),
      ),
    ),
  create: credentialProcedure
    .errors(triggerErrors)
    .input(TriggerCreateInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      triggerDto(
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
  update: credentialProcedure
    .errors(triggerErrors)
    .input(TriggerUpdateInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) => {
      const { triggerId, ...changes } = input;
      return triggerDto(
        context.cradle,
        unwrapOrThrowORPC(
          await context.cradle.triggers.update(triggerId, changes, {
            actor: {
              type: "user",
              userId: context.user.id,
              name: context.user.name || context.user.email,
            },
          }),
          errors,
        ),
      );
    }),
  pause: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerRef)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) =>
      triggerDto(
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
      triggerDto(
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
      triggerDto(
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
        await context.cradle.triggers.delete(
          input.triggerId,
          personActor(context.user),
        ),
        errors,
      );
    }),
  test: credentialProcedure
    .errors(triggerErrors)
    .input(TriggerTestInput)
    .output(TriggerTestDto)
    .handler(async ({ context, input, errors }) => {
      const trigger = unwrapOrThrowORPC(
        await context.cradle.triggers.get(input.triggerId),
        errors,
      );
      if (
        trigger.ownerAgentId !== null &&
        (input.handler !== undefined ||
          input.targetIds !== undefined ||
          input.allowedHosts !== undefined)
      )
        throw errors.OWNED_BY_AGENT();
      const draft = unwrapOrThrowORPC(
        await context.cradle.triggers.draft(trigger, input),
        errors,
      );
      let request: HandlerRequest | undefined;
      if (input.requestId !== undefined) {
        const stored = unwrapOrThrowORPC(
          await context.cradle.webhooks.request(input.requestId),
          errors,
        );
        if (stored.triggerId !== trigger.id) throw errors.REQUEST_NOT_FOUND();
        request = toHandlerRequest(stored);
      }
      return context.cradle.triggers.dryRun(draft, {
        handler: input.handler,
        request,
      });
    }),
  history: authenticatedProcedure
    .errors(triggerErrors)
    .input(TriggerHistoryQuery)
    .output(TriggerHistoryDto)
    .handler(async ({ context, input, errors }) => {
      const { triggers, webhooks } = context.cradle;
      const trigger = unwrapOrThrowORPC(
        await triggers.get(input.triggerId),
        errors,
      );
      const redact = (text: string) => triggers.redact(text);
      const options = {
        results: input.results,
        page: input.page,
        limit: TRIGGER_HISTORY_PAGE_SIZE,
      };
      if (trigger.kind === "webhook") {
        const { entries, total } = await webhooks.history(trigger.id, options);
        return {
          entries: entries.map(({ request, run }) => ({
            id: request.id,
            at: request.receivedAt,
            run: run === null ? null : toTriggerRunDto(run, redact),
            request: requestDto(context.cradle, request),
          })),
          total,
        };
      }
      const { runs, total } = await triggers.history(trigger.id, options);
      return {
        entries: runs.map((run) => ({
          id: run.id,
          at: run.startedAt,
          run: toTriggerRunDto(run, redact),
          request: null,
        })),
        total,
      };
    }),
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
