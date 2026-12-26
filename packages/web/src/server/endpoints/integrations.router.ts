import * as z from "zod";

import { GrantHistoryDto } from "@/definitions/grant.defn";
import {
  ConfigProblem,
  PersonDto,
  SuggestedAccountDto,
  SuggestedAccountsInput,
  ExternalIdentityDto,
  ExternalIdentityInput,
  ExternalIdentityRef,
  IntegrationConfigHistoryInput,
  IntegrationConfigHistoryPage,
  IntegrationCreateInput,
  IntegrationDto,
  IntegrationEventAgentInput,
  IntegrationGrantInput,
  IntegrationKindDto,
  IntegrationLevelInput,
  IntegrationHistoryQuery,
  IntegrationObjectRef,
  IntegrationObjectsInput,
  IntegrationObjectsPage,
  IntegrationRef,
  IntegrationRevokeInput,
  IntegrationUpdateInput,
  IntegrationUnknownSendersInput,
} from "@/definitions/integration.defn";
import {
  IntegrationEventDetailsDto,
  IntegrationEventDto,
  IntegrationEventRef,
  IntegrationEventsInput,
  IntegrationEventsPage,
} from "@/definitions/integrationEvent.defn";
import {
  authenticatedProcedure,
  credentialProcedure,
  personActor,
} from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { sharedEnv } from "@/shared-env";

const editErrors = {
  INTEGRATION_NOT_FOUND: { status: 404 },
  UNKNOWN_KIND: { status: 404 },
  NAME_TAKEN: { status: 409 },
  AGENT_NOT_FOUND: { status: 404 },
  AGENT_ARCHIVED: { status: 400 },
  SETTINGS_FORBIDDEN: { status: 403 },
  INTEGRATION_CHANGED: { status: 409 },
  CONFIG_INVALID: { status: 400, data: ConfigProblem },
  NOT_ACCOUNT_OWNER: { status: 403, data: z.object({ owner: z.string() }) },
  HANDLER_FAILED: { status: 500 },
  NOT_ADMINISTRATOR: { status: 403 },
};

const grantErrors = {
  INTEGRATION_NOT_FOUND: { status: 404 },
  GRANT_FORBIDDEN: { status: 403 },
  RECIPIENT_NOT_FOUND: { status: 404 },
  GRANT_NOT_FOUND: { status: 404 },
  COMMAND_UNSUPPORTED: { status: 400 },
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
              personActor(context.user),
            )
          : await context.cradle.integrations.delete(
              input.integrationId,
              personActor(context.user),
            ),
        errors,
      );
    }),
  history: credentialProcedure
    .input(IntegrationHistoryQuery)
    .output(GrantHistoryDto)
    .handler(async ({ context, input }) =>
      context.cradle.integrations.history(input.integrationId, input.page),
    ),
  grant: credentialProcedure
    .errors(grantErrors)
    .input(IntegrationGrantInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.grant(
          input.integrationId,
          input.recipients,
          input.level,
          personActor(context.user),
        ),
        errors,
      );
    }),
  setLevel: credentialProcedure
    .errors(grantErrors)
    .input(IntegrationLevelInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.setLevel(
          input.integrationId,
          input.grantId,
          input.level,
          personActor(context.user),
        ),
        errors,
      );
    }),
  revoke: credentialProcedure
    .errors(grantErrors)
    .input(IntegrationRevokeInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.revoke(
          input.integrationId,
          { grantId: input.grantId },
          personActor(context.user),
        ),
        errors,
      );
    }),
  setEventAgent: authenticatedProcedure
    .errors(editErrors)
    .input(IntegrationEventAgentInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.setEventAgent(
          input.integrationId,
          input.agentId,
          personActor(context.user),
        ),
        errors,
      );
    }),
  objects: authenticatedProcedure
    .errors(editErrors)
    .input(IntegrationObjectsInput)
    .output(IntegrationObjectsPage)
    .handler(async ({ context, input, errors }) => {
      const { integrationId, ...query } = input;
      const integration = unwrapOrThrowORPC(
        await context.cradle.integrations.get(integrationId),
        errors,
      );
      return context.cradle.integrations.objects(integration, query);
    }),
  events: authenticatedProcedure
    .errors({ INTEGRATION_NOT_FOUND: { status: 404 } })
    .input(IntegrationEventsInput)
    .output(IntegrationEventsPage)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.integrationEvents.list(input),
        errors,
      ),
    ),
  latestEvent: authenticatedProcedure
    .errors({ INTEGRATION_NOT_FOUND: { status: 404 } })
    .input(IntegrationEventRef.pick({ integrationId: true }))
    .output(IntegrationEventDto.nullable())
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.integrationEvents.latest(input.integrationId),
        errors,
      ),
    ),
  event: authenticatedProcedure
    .errors({
      INTEGRATION_NOT_FOUND: { status: 404 },
      EVENT_NOT_FOUND: { status: 404 },
    })
    .input(IntegrationEventRef)
    .output(IntegrationEventDetailsDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.integrationEvents.get(
          input.integrationId,
          input.eventId,
        ),
        errors,
      ),
    ),
  removeObject: authenticatedProcedure
    .errors(editErrors)
    .input(IntegrationObjectRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.get(input.integrationId),
        errors,
      );
      unwrapOrThrowORPC(
        await context.cradle.integrations.removeObject(
          input.integrationId,
          input.objectRef,
          personActor(context.user),
        ),
        errors,
      );
    }),
  setAllowUnknownSenders: authenticatedProcedure
    .errors(editErrors)
    .input(IntegrationUnknownSendersInput)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.integrations.setAllowUnknownSenders(
          input.integrationId,
          input.allow,
          context.user.id,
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
  people: authenticatedProcedure
    .output(z.object({ people: z.array(PersonDto) }))
    .handler(async ({ context }) => ({
      people: await context.cradle.people.list(),
    })),
  suggestedAccounts: authenticatedProcedure
    .input(SuggestedAccountsInput)
    .output(z.object({ accounts: z.array(SuggestedAccountDto) }))
    .handler(async ({ context, input }) => ({
      accounts: await context.cradle.people.suggestions(input.kind),
    })),
  linkSuggestedAccount: authenticatedProcedure
    .errors({ ...integrationErrors, NOT_SUGGESTED: { status: 409 } })
    .input(ExternalIdentityRef)
    .output(ExternalIdentityDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.people.linkSuggested(context.user.id, input),
        errors,
      ),
    ),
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
