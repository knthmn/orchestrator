import * as z from "zod";

import {
  ConfigProblem,
  RecentIntegrationAccountsInput,
  RecentIntegrationAccountsDto,
  ExternalIdentityDto,
  ExternalIdentityInput,
  ExternalIdentityRef,
  IntegrationConfigHistoryInput,
  IntegrationConfigHistoryPage,
  IntegrationCreateInput,
  IntegrationDto,
  IntegrationFallbackInput,
  IntegrationKindDto,
  IntegrationRef,
  IntegrationUpdateInput,
  IntegrationUnknownSendersInput,
} from "@/definitions/integration.defn";
import {
  authenticatedProcedure,
  credentialProcedure,
} from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { sharedEnv } from "@/shared-env";

const editErrors = {
  INTEGRATION_NOT_FOUND: { status: 404 },
  UNKNOWN_KIND: { status: 404 },
  SCOPE_NOT_FOUND: { status: 404 },
  INTEGRATION_EXISTS: { status: 409 },
  AGENT_NOT_FOUND: { status: 404 },
  AGENT_OUTSIDE_SCOPE: { status: 400 },
  AGENT_ARCHIVED: { status: 400 },
  SETTINGS_FORBIDDEN: { status: 403 },
  INTEGRATION_CHANGED: { status: 409 },
  CONFIG_INVALID: { status: 400, data: ConfigProblem },
  NOT_ACCOUNT_OWNER: { status: 403, data: z.object({ owner: z.string() }) },
};

const integrationErrors = {
  INTEGRATION_NOT_FOUND: { status: 404 },
  UNKNOWN_KIND: { status: 404 },
  IDENTITY_EXISTS: { status: 409 },
  IDENTITY_NOT_FOUND: { status: 404 },
  SIGNING_SECRET_NOT_SET: { status: 404 },
};

export const integrationsRouter = {
  list: authenticatedProcedure
    .output(z.object({ integrations: z.array(IntegrationDto) }))
    .handler(async ({ context }) => ({
      integrations: await context.cradle.integrations.list(sharedEnv.ORIGIN),
    })),
  configHistory: authenticatedProcedure
    .input(IntegrationConfigHistoryInput)
    .output(IntegrationConfigHistoryPage)
    .handler(async ({ context, input }) =>
      context.cradle.integrations.configHistory(
        input.integrationId,
        input.beforeId,
      ),
    ),
  kinds: authenticatedProcedure
    .output(z.object({ kinds: z.array(IntegrationKindDto) }))
    .handler(({ context }) => ({
      kinds: context.cradle.integrationKinds.map((kind) => ({
        kind: kind.kind,
        name: kind.name,
        credentialDescription: kind.credential.description,
        signingSecretDescription: kind.signingSecret?.description ?? null,
        configFields: kind.config?.fields ?? [],
      })),
    })),
  create: credentialProcedure
    .errors(editErrors)
    .input(IntegrationCreateInput)
    .output(IntegrationRef)
    .handler(async ({ context, input, errors }) => ({
      integrationId: unwrapOrThrowORPC(
        await context.cradle.integrations.create(input, context.user),
        errors,
      ).id,
    })),
  update: credentialProcedure
    .errors(editErrors)
    .input(IntegrationUpdateInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.update(
          input.integrationId,
          input,
          context.user,
        ),
        errors,
      );
    }),
  delete: authenticatedProcedure
    .errors(editErrors)
    .input(IntegrationRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        (await context.cradle.oauth.ownerOf(input.integrationId))
          ? await context.cradle.oauth.unlink(
              input.integrationId,
              context.user.id,
            )
          : await context.cradle.integrations.delete(input.integrationId),
        errors,
      );
    }),
  setFallbackAgent: authenticatedProcedure
    .errors(editErrors)
    .input(IntegrationFallbackInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.setFallbackAgent(
          input.integrationId,
          input.agentId,
          context.user,
        ),
        errors,
      );
    }),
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
  revealSigningSecret: credentialProcedure
    .errors(integrationErrors)
    .input(z.object({ integrationId: z.string() }))
    .output(z.object({ value: z.string() }))
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.integrations.revealSigningSecret(
          input.integrationId,
        ),
        errors,
      ),
    ),
  resetSigningSecret: authenticatedProcedure
    .errors(integrationErrors)
    .input(IntegrationRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.resetSigningSecret(
          input.integrationId,
        ),
        errors,
      );
    }),
  recentAccounts: authenticatedProcedure
    .errors({ INTEGRATION_NOT_FOUND: { status: 404 } })
    .input(RecentIntegrationAccountsInput)
    .output(RecentIntegrationAccountsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.integrations.recentAccounts(input.integrationId),
        errors,
      ),
    ),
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
