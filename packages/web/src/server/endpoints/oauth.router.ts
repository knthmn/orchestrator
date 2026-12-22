import * as z from "zod";

import { IntegrationRef } from "@/definitions/integration.defn";
import {
  OAuthAppCreateInput,
  OAuthAppProblem,
  OAuthAppRef,
  OAuthAppsDto,
  OAuthAppUpdateInput,
  OAuthCompleteInput,
  OAuthDiscoverInput,
  OAuthEndpoints,
  OAuthInboundInput,
  OAuthIdentityLinkInput,
  OAuthLinkInput,
  OAuthLinkProblem,
} from "@/definitions/oauth.defn";
import {
  authenticatedProcedure,
  credentialProcedure,
  personActor,
} from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { oauthRedirectUri } from "@/server/services/OAuthService";
import { sharedEnv } from "@/shared-env";

const appErrors = {
  OAUTH_APP_NOT_FOUND: { status: 404 },
  OAUTH_APP_INVALID: { status: 400, data: OAuthAppProblem },
};

const linkErrors = {
  ...appErrors,
  INTEGRATION_NOT_FOUND: { status: 404 },
  SCOPE_NOT_FOUND: { status: 404 },
  INTEGRATION_CHANGED: { status: 409 },
  NOT_ACCOUNT_OWNER: { status: 403, data: z.object({ owner: z.string() }) },
  NAME_TAKEN: { status: 409 },
  CONFIG_INVALID: { status: 400, data: OAuthLinkProblem },
};

const inboundErrors = {
  INTEGRATION_NOT_FOUND: { status: 404 },
  NOT_ACCOUNT_OWNER: { status: 403, data: z.object({ owner: z.string() }) },
  INBOUND_UNAVAILABLE: { status: 400, data: OAuthLinkProblem },
};

export const oauthRouter = {
  apps: authenticatedProcedure
    .output(OAuthAppsDto)
    .handler(async ({ context }) => ({
      apps: await context.cradle.oauth.listApps(sharedEnv.ORIGIN),
      redirectUri: oauthRedirectUri(sharedEnv.ORIGIN),
    })),
  discover: authenticatedProcedure
    .errors({ DISCOVERY_FAILED: { status: 400, data: OAuthLinkProblem } })
    .input(OAuthDiscoverInput)
    .output(OAuthEndpoints)
    .handler(async ({ context, input, errors }) => {
      const found = await context.cradle.oauth.discover(input.issuerUrl);
      if (found.isErr())
        throw errors.DISCOVERY_FAILED({ data: { message: found.error } });
      return found.value;
    }),
  createApp: credentialProcedure
    .errors(appErrors)
    .input(OAuthAppCreateInput)
    .output(OAuthAppRef)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.oauth.createApp(input), errors),
    ),
  updateApp: credentialProcedure
    .errors(appErrors)
    .input(OAuthAppUpdateInput)
    .output(z.object({ reconnectRequired: z.number() }))
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(await context.cradle.oauth.updateApp(input), errors),
    ),
  deleteApp: authenticatedProcedure
    .errors(appErrors)
    .input(OAuthAppRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.oauth.deleteApp(
          input.appId,
          personActor(context.user),
        ),
        errors,
      );
    }),
  startLink: credentialProcedure
    .errors(linkErrors)
    .input(OAuthLinkInput)
    .output(z.object({ url: z.string() }))
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.startLink(
          input,
          { id: context.session.id, userId: context.user.id },
          sharedEnv.ORIGIN,
        ),
        errors,
      ),
    ),
  identityApps: authenticatedProcedure
    .output(z.record(z.string(), z.uuid()))
    .handler(({ context }) => context.cradle.oauth.identityApps()),
  startIdentityLink: credentialProcedure
    .errors({ NO_SIGN_IN_APP: { status: 400 } })
    .input(OAuthIdentityLinkInput)
    .output(z.object({ url: z.string() }))
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.startIdentityLink(
          input.kind,
          { id: context.session.id, userId: context.user.id },
          sharedEnv.ORIGIN,
        ),
        errors,
      ),
    ),
  completeLink: credentialProcedure
    .errors({
      LINK_FAILED: {
        status: 400,
        data: z.object({
          reason: z.string(),
          message: z.string(),
          integrationId: z.uuid().nullable(),
          identityKind: z.string().optional(),
        }),
      },
    })
    .input(OAuthCompleteInput)
    .output(z.union([IntegrationRef, z.object({ identityKind: z.string() })]))
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.oauth.complete(
          input,
          {
            id: context.session.id,
            userId: context.user.id,
            name: context.user.name,
          },
          sharedEnv.ORIGIN,
        ),
        errors,
      ),
    ),
  unlink: credentialProcedure
    .errors(linkErrors)
    .input(IntegrationRef)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(
        await context.cradle.oauth.unlink(
          input.integrationId,
          personActor(context.user),
        ),
        errors,
      );
    }),
  setInbound: credentialProcedure
    .errors(inboundErrors)
    .input(OAuthInboundInput)
    .handler(async ({ context, input, errors }) => {
      const { gmailInbound } = context.cradle;
      unwrapOrThrowORPC(
        input.action === "enable"
          ? await gmailInbound.enable(input.integrationId, context.user.id)
          : input.action === "disable"
            ? await gmailInbound.disable(input.integrationId, context.user.id)
            : await gmailInbound.retry(input.integrationId, context.user.id),
        errors,
      );
    }),
};
