import { eventIterator } from "@orpc/server";

import {
  EndpointModelListDto,
  EndpointModelListInput,
  EndpointSaveInput,
  EndpointTestInput,
  ModelConnectionListDto,
  ModelConnectionRef,
  ModelConnectionRenameInput,
  ModelConnectionTestDto,
  SubscriptionSignInAnswerInput,
  SubscriptionSignInEvent,
  SubscriptionSignInInput,
} from "@/definitions/modelConnection.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const CONNECTION_NOT_FOUND = { status: 404 };
const DUPLICATE_NAME = { status: 409 };
const TOO_MANY_CONNECTIONS = { status: 400 };
const SIGN_IN_NOT_WAITING = { status: 409 };

const writeErrors = {
  CONNECTION_NOT_FOUND,
  DUPLICATE_NAME,
  TOO_MANY_CONNECTIONS,
};

export const modelConnectionsRouter = {
  list: authenticatedProcedure
    .output(ModelConnectionListDto)
    .handler(({ context }) => context.cradle.modelProviders.list()),
  saveEndpoint: authenticatedProcedure
    .errors(writeErrors)
    .input(EndpointSaveInput)
    .output(ModelConnectionListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.saveEndpoint(input),
        errors,
      ),
    ),
  rename: authenticatedProcedure
    .errors(writeErrors)
    .input(ModelConnectionRenameInput)
    .output(ModelConnectionListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.rename(input),
        errors,
      ),
    ),
  remove: authenticatedProcedure
    .errors({ CONNECTION_NOT_FOUND })
    .input(ModelConnectionRef)
    .output(ModelConnectionListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.remove(input.id),
        errors,
      ),
    ),
  test: authenticatedProcedure
    .errors({ CONNECTION_NOT_FOUND })
    .input(ModelConnectionRef)
    .output(ModelConnectionTestDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.test(input.id),
        errors,
      ),
    ),
  testEndpoint: authenticatedProcedure
    .errors({ CONNECTION_NOT_FOUND })
    .input(EndpointTestInput)
    .output(ModelConnectionTestDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.testEndpoint(input),
        errors,
      ),
    ),
  listEndpointModels: authenticatedProcedure
    .errors({ CONNECTION_NOT_FOUND })
    .input(EndpointModelListInput)
    .output(EndpointModelListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.listEndpointModels(input),
        errors,
      ),
    ),
  signIn: authenticatedProcedure
    .input(SubscriptionSignInInput)
    .output(eventIterator(SubscriptionSignInEvent))
    .handler(async function* ({ context, input, signal }) {
      yield* context.cradle.subscriptionSignIn.run(
        context.user.id,
        input,
        signal,
      );
    }),
  answerSignIn: authenticatedProcedure
    .errors({ SIGN_IN_NOT_WAITING })
    .input(SubscriptionSignInAnswerInput)
    .handler(({ context, input, errors }) => {
      if (
        !context.cradle.subscriptionSignIn.answer(
          context.user.id,
          input.flowId,
          input.code,
        )
      ) {
        throw errors.SIGN_IN_NOT_WAITING();
      }
    }),
};
