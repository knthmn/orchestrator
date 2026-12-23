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
  TriggerRunListDto,
  TriggerRunRef,
  TriggerRunsQuery,
  TriggerTestDto,
  TriggerTestInput,
  TriggerUpdateInput,
  WebhookRequestDto,
  WebhookRequestListDto,
  WebhookRequestsQuery,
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

const triggerErrors = {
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
  ...handlerSecretsErrors,
};

const dto = (cradle: Cradle, trigger: Trigger) =>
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
  create: credentialProcedure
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
  update: credentialProcedure
    .errors(triggerErrors)
    .input(TriggerUpdateInput)
    .output(TriggerDto)
    .handler(async ({ context, input, errors }) => {
      const { triggerId, ...changes } = input;
      return dto(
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
  runs: authenticatedProcedure
    .input(TriggerRunsQuery)
    .output(TriggerRunListDto)
    .handler(async ({ context, input }) => {
      const rows = await context.cradle.triggers.runs(
        input.triggerId,
        input.limit + 1,
        input.before,
      );
      const runs = rows.slice(0, input.limit);
      const last = runs.at(-1);
      return {
        runs: runs.map((run) =>
          toTriggerRunDto(run, (text) => context.cradle.triggers.redact(text)),
        ),
        nextCursor:
          rows.length > input.limit && last !== undefined
            ? { startedAt: last.startedAt, id: last.id }
            : null,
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
  webhookRequests: authenticatedProcedure
    .input(WebhookRequestsQuery)
    .output(WebhookRequestListDto)
    .handler(async ({ context, input }) => {
      const rows = await context.cradle.webhooks.requests(
        input.triggerId,
        input.limit + 1,
        input.before,
      );
      const requests = rows.slice(0, input.limit);
      const last = requests.at(-1);
      return {
        requests: requests.map((request) =>
          requestDto(context.cradle, request),
        ),
        nextCursor:
          rows.length > input.limit && last !== undefined
            ? { receivedAt: last.receivedAt, id: last.id }
            : null,
      };
    }),
};
