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
  ProviderKeySaveInput,
  SubscriptionSignInAnswerInput,
  SubscriptionSignInEvent,
  SubscriptionSignInInput,
} from "@/definitions/modelConnection.defn";
import {
  QuotaHistoryInput,
  QuotaHistoryDto,
  ModelQuotaListDto,
} from "@/definitions/modelQuota.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";

const CONNECTION_NOT_FOUND = { status: 404 };
const DUPLICATE_NAME = { status: 409 };
const TOO_MANY_CONNECTIONS = { status: 400 };
const KEY_TEST_FAILED = { status: 400 };
const SIGN_IN_NOT_WAITING = { status: 409 };
const SIGN_IN_ANSWER_INVALID = { status: 400 };

const writeErrors = {
  CONNECTION_NOT_FOUND,
  DUPLICATE_NAME,
  TOO_MANY_CONNECTIONS,
  KEY_TEST_FAILED,
};

export const modelConnectionsRouter = {
  list: authenticatedProcedure
    .output(ModelConnectionListDto)
    .handler(({ context }) => context.cradle.modelProviders.list()),
  quotaHistory: authenticatedProcedure
    .input(QuotaHistoryInput)
    .output(QuotaHistoryDto)
    .handler(({ context, input }) => context.cradle.modelQuota.history(input)),
  refreshCatalog: authenticatedProcedure
    .errors({
      CONNECTION_NOT_FOUND,
      CATALOG_REFRESH_UNSUPPORTED: { status: 400 },
    })
    .input(ModelConnectionRef)
    .output(ModelConnectionListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.refreshCatalog(input.id),
        errors,
      ),
    ),
  quotas: authenticatedProcedure
    .output(ModelQuotaListDto)
    .handler(({ context }) => context.cradle.modelQuota.list()),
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
  saveProviderKey: authenticatedProcedure
    .errors(writeErrors)
    .input(ProviderKeySaveInput)
    .output(ModelConnectionListDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.modelProviders.saveProviderKey(input),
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
    .errors({ SIGN_IN_NOT_WAITING, SIGN_IN_ANSWER_INVALID })
    .input(SubscriptionSignInAnswerInput)
    .handler(({ context, input, errors }) => {
      const result = context.cradle.subscriptionSignIn.answer(
        context.user.id,
        input.flowId,
        input.promptId,
        input.value,
      );
      if (result === "notWaiting") throw errors.SIGN_IN_NOT_WAITING();
      if (result === "invalid") throw errors.SIGN_IN_ANSWER_INVALID();
    }),
};
