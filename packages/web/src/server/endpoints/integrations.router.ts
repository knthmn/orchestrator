import * as z from "zod";

import {
  ExternalIdentityDto,
  ExternalIdentityInput,
  ExternalIdentityRef,
  IntegrationDto,
  IntegrationUnknownSendersInput,
} from "@/definitions/integration.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { sharedEnv } from "@/shared-env";

const integrationErrors = {
  INTEGRATION_NOT_FOUND: { status: 404 },
  UNKNOWN_KIND: { status: 404 },
  IDENTITY_EXISTS: { status: 409 },
  IDENTITY_NOT_FOUND: { status: 404 },
};

export const integrationsRouter = {
  list: authenticatedProcedure
    .output(z.object({ integrations: z.array(IntegrationDto) }))
    .handler(async ({ context }) => ({
      integrations: await context.cradle.integrations.list(sharedEnv.ORIGIN),
    })),
  setAllowUnknownSenders: authenticatedProcedure
    .errors(integrationErrors)
    .input(IntegrationUnknownSendersInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.setAllowUnknownSenders(
          input.integrationId,
          input.allow,
        ),
        errors,
      );
    }),
  identities: authenticatedProcedure
    .output(z.object({ identities: z.array(ExternalIdentityDto) }))
    .handler(async ({ context }) => ({
      identities: await context.cradle.integrations.identities(),
    })),
  addIdentity: authenticatedProcedure
    .errors(integrationErrors)
    .input(ExternalIdentityInput)
    .output(ExternalIdentityDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.integrations.addIdentity(context.user.id, input),
        errors,
      ),
    ),
  removeIdentity: authenticatedProcedure
    .errors(integrationErrors)
    .input(ExternalIdentityRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.removeIdentity(input),
        errors,
      );
    }),
};
