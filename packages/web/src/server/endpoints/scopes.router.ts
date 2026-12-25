import {
  OrganizationDto,
  OrganizationInstructionsInput,
  ScopeContentsListDto,
  ScopeHistoryQuery,
  ScopeHistoryDto,
  ScopeCreateInput,
  ScopeDto,
  ScopeInstructionsInput,
  ScopeListDto,
  ScopeOwnedObjectsDto,
  ScopeOwnedObjectsQuery,
  ScopeRef,
  ScopeTrustPolicyInput,
  ScopeUpdateInput,
} from "@/definitions/scope.defn";
import {
  authenticatedProcedure,
  personActor,
} from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { toScopeDto } from "@/server/services/ScopeService";

const scopeErrors = {
  SCOPE_NOT_FOUND: { status: 404 },
  NOT_ADMINISTRATOR: { status: 403 },
  NAME_TAKEN: { status: 409 },
  LAST_SCOPE: { status: 409 },
  SCOPE_NOT_EMPTY: { status: 409 },
};

export const scopesRouter = {
  list: authenticatedProcedure
    .output(ScopeListDto)
    .handler(async ({ context }) => ({
      scopes: (await context.cradle.scopes.list()).map(toScopeDto),
    })),
  contents: authenticatedProcedure
    .output(ScopeContentsListDto)
    .handler(async ({ context }) => ({
      scopes: await context.cradle.scopes.contents(),
    })),
  ownedObjects: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeOwnedObjectsQuery)
    .output(ScopeOwnedObjectsDto)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.scopes.get(input.scopeId), errors);
      return context.cradle.scopes.ownedObjects(input.scopeId, input.agentId);
    }),
  history: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeHistoryQuery)
    .output(ScopeHistoryDto)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.scopes.get(input.scopeId), errors);
      return context.cradle.scopes.history(input.scopeId, input.page);
    }),
  create: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeCreateInput)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(
          await context.cradle.scopes.create(input, personActor(context.user)),
          errors,
        ),
      ),
    ),
  update: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeUpdateInput)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(
          await context.cradle.scopes.update(
            input.scopeId,
            { name: input.name, color: input.color },
            personActor(context.user),
          ),
          errors,
        ),
      ),
    ),
  setInstructions: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeInstructionsInput)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(
          await context.cradle.scopes.setInstructions(
            input.scopeId,
            input.instructions,
            personActor(context.user),
          ),
          errors,
        ),
      ),
    ),
  setTrustPolicy: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeTrustPolicyInput)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(
          await context.cradle.scopes.setTrustPolicy(
            input.scopeId,
            input.trustPolicy,
            personActor(context.user),
          ),
          errors,
        ),
      ),
    ),
  delete: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeRef)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(
          await context.cradle.scopes.delete(
            input.scopeId,
            personActor(context.user),
          ),
          errors,
        ),
      ),
    ),
  organization: authenticatedProcedure
    .output(OrganizationDto)
    .handler(({ context }) => context.cradle.organization.get()),
  setOrganizationInstructions: authenticatedProcedure
    .errors(scopeErrors)
    .input(OrganizationInstructionsInput)
    .output(OrganizationDto)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.organization.setInstructions(
          input.instructions,
          personActor(context.user),
        ),
        errors,
      ),
    ),
};
