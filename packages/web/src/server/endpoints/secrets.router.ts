import * as z from "zod";

import { GrantHistoryDto } from "@/definitions/grant.defn";
import {
  SecretCreateInput,
  SecretDto,
  SecretGrantInput,
  SecretListDto,
  SecretHistoryQuery,
  SecretRef,
  SecretRevokeInput,
  SecretSetValueInput,
  SecretUpdateInput,
} from "@/definitions/secret.defn";
import { credentialProcedure, personActor } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

export const handlerSecretsErrors = {
  SECRET_NAME_CONFLICT: {
    status: 409,
    data: z.object({ key: z.string(), trigger: z.string() }),
  },
  SIGNING_KEY_AS_SECRET: {
    status: 409,
    data: z.object({ key: z.string(), trigger: z.string() }),
  },
  TOO_MANY_SECRETS: {
    status: 409,
    data: z.object({ trigger: z.string() }),
  },
};

const secretErrors = {
  GRANT_FORBIDDEN: { status: 403 },
  SECRET_NOT_FOUND: { status: 404 },
  GRANT_NOT_FOUND: { status: 404 },
  KEY_TAKEN: { status: 409 },
  NOT_DECLARER: { status: 403 },
  RECIPIENT_NOT_FOUND: { status: 404 },
  INVALID_VALUE: { status: 400 },
  ...handlerSecretsErrors,
};

export const secretsRouter = {
  list: credentialProcedure
    .output(SecretListDto)
    .handler(async ({ context }) => ({
      secrets: await context.cradle.secrets.list(),
    })),
  history: credentialProcedure
    .input(SecretHistoryQuery)
    .output(GrantHistoryDto)
    .handler(async ({ context, input }) =>
      context.cradle.secrets.history(input.secretId, input.page),
    ),
  create: credentialProcedure
    .errors(secretErrors)
    .input(SecretCreateInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.secrets.create(input), errors),
    ),
  update: credentialProcedure
    .errors(secretErrors)
    .input(SecretUpdateInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.secrets.update(
          input.secretId,
          input.description,
          personActor(context.user),
        ),
        errors,
      ),
    ),
  grant: credentialProcedure
    .errors(secretErrors)
    .input(SecretGrantInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.secrets.grant(
          input.secretId,
          input.recipients,
          personActor(context.user),
        ),
        errors,
      ),
    ),
  revoke: credentialProcedure
    .errors(secretErrors)
    .input(SecretRevokeInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.secrets.revoke(
          input.secretId,
          { grantId: input.grantId },
          personActor(context.user),
        ),
        errors,
      ),
    ),
  setValue: credentialProcedure
    .errors(secretErrors)
    .input(SecretSetValueInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.secrets.setValue(
          input.secretId,
          input.value,
          personActor(context.user),
        ),
        errors,
      ),
    ),
  deleteValue: credentialProcedure
    .errors(secretErrors)
    .input(SecretRef)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.secrets.deleteValue(
          input.secretId,
          personActor(context.user),
        ),
        errors,
      ),
    ),
  delete: credentialProcedure
    .errors(secretErrors)
    .input(SecretRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.secrets.delete(
          input.secretId,
          personActor(context.user),
        ),
        errors,
      );
    }),
};
