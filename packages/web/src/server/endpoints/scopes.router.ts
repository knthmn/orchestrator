import {
  ScopeCreateInput,
  ScopeDto,
  ScopeListDto,
  ScopeRef,
  ScopeRenameInput,
} from "@/definitions/scope.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { toScopeDto } from "@/server/services/ScopeService";

const scopeErrors = {
  SCOPE_NOT_FOUND: { status: 404 },
  NAME_TAKEN: { status: 409 },
  ROOT_IS_PERMANENT: { status: 409 },
  SCOPE_NOT_EMPTY: { status: 409 },
};

export const scopesRouter = {
  list: authenticatedProcedure
    .output(ScopeListDto)
    .handler(async ({ context }) => ({
      scopes: (await context.cradle.scopes.list()).map(toScopeDto),
    })),
  create: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeCreateInput)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(await context.cradle.scopes.create(input), errors),
      ),
    ),
  rename: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeRenameInput)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(
          await context.cradle.scopes.rename(input.scopeId, input.name),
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
          await context.cradle.scopes.delete(input.scopeId),
          errors,
        ),
      ),
    ),
};
