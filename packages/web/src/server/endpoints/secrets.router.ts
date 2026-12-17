import {
  SecretCreateInput,
  SecretDto,
  SecretListDto,
  SecretMoveInput,
  SecretRef,
  SecretSetValueInput,
  SecretUpdateInput,
} from "@/definitions/secret.defn";
import { credentialProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { toSecretDto } from "@/server/services/SecretService";

const secretErrors = {
  GRANT_FORBIDDEN: { status: 403 },
  SECRET_NOT_FOUND: { status: 404 },
  KEY_TAKEN: { status: 409 },
  AGENT_NOT_FOUND: { status: 404 },
  AGENT_OUTSIDE_SCOPE: { status: 400 },
  SCOPE_NOT_FOUND: { status: 404 },
  INVALID_VALUE: { status: 400 },
};

export const secretsRouter = {
  list: credentialProcedure
    .output(SecretListDto)
    .handler(async ({ context }) => ({
      secrets: (await context.cradle.secrets.list()).map(toSecretDto),
    })),
  create: credentialProcedure
    .errors(secretErrors)
    .input(SecretCreateInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      toSecretDto(
        unwrapOrThrowORPC(
          await context.cradle.secrets.create({
            ...input,
            granter: { userId: context.user.id, name: context.user.name },
          }),
          errors,
        ),
      ),
    ),
  update: credentialProcedure
    .errors(secretErrors)
    .input(SecretUpdateInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) => {
      const { secretId, ...changes } = input;
      return toSecretDto(
        unwrapOrThrowORPC(
          await context.cradle.secrets.update(secretId, changes, {
            userId: context.user.id,
            name: context.user.name,
          }),
          errors,
        ),
      );
    }),
  move: credentialProcedure
    .errors(secretErrors)
    .input(SecretMoveInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      toSecretDto(
        unwrapOrThrowORPC(
          await context.cradle.secrets.move(input.secretId, input.scopeId),
          errors,
        ),
      ),
    ),
  setValue: credentialProcedure
    .errors(secretErrors)
    .input(SecretSetValueInput)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      toSecretDto(
        unwrapOrThrowORPC(
          await context.cradle.secrets.setValue(input.secretId, input.value),
          errors,
        ),
      ),
    ),
  deleteValue: credentialProcedure
    .errors(secretErrors)
    .input(SecretRef)
    .output(SecretDto)
    .handler(async ({ context, input, errors }) =>
      toSecretDto(
        unwrapOrThrowORPC(
          await context.cradle.secrets.deleteValue(input.secretId),
          errors,
        ),
      ),
    ),
  delete: credentialProcedure
    .errors(secretErrors)
    .input(SecretRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.secrets.delete(input.secretId),
        errors,
      );
    }),
};
