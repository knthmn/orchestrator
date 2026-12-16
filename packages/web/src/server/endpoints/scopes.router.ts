import {
  ScopeContentsListDto,
  ScopeHistoryQuery,
  ScopeHistoryDto,
  ScopeCreateInput,
  ScopeDefaultAgentInput,
  ScopeDto,
  ScopeInstructionsInput,
  ScopeListDto,
  ScopeOwnedObjectsDto,
  ScopeRef,
  ScopeUpdateInput,
} from "@/definitions/scope.defn";
import {
  ScopeMovePreview,
  ScopeMoveInput,
  ScopeDestination,
} from "@/definitions/scopeMove.defn";
import { authenticatedProcedure } from "@/server/endpoints/procedure";
import { unwrapOrThrowORPC } from "@/server/resultUtils";
import { toScopeDto } from "@/server/services/ScopeService";

const scopeErrors = {
  SCOPE_NOT_FOUND: { status: 404 },
  SCOPE_NOT_MANAGED: { status: 403 },
  NAME_TAKEN: { status: 409 },
  ROOT_IS_PERMANENT: { status: 409 },
  SCOPE_NOT_EMPTY: { status: 409 },
  AGENT_NOT_FOUND: { status: 404 },
  AGENT_NOT_IN_SCOPE: { status: 409 },
  AGENT_ARCHIVED: { status: 409 },
  ROOT_NEEDS_DEFAULT: { status: 409 },
};

const moveErrors = {
  NAME_TAKEN: { status: 409 },
  INVALID_PARENT: { status: 409 },
  STALE_MOVE: { status: 409 },
  MOVE_BLOCKED: { status: 409 },
  TREE_BUSY: { status: 409 },
};

export const scopesRouter = {
  previewMove: authenticatedProcedure
    .errors(moveErrors)
    .input(ScopeDestination)
    .output(ScopeMovePreview)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.scopes.previewMove(input, {
          kind: "person",
          id: context.user.id,
          name: context.user.name || context.user.email,
        }),
        errors,
      ),
    ),
  move: authenticatedProcedure
    .errors(moveErrors)
    .input(ScopeMoveInput)
    .output(ScopeMovePreview)
    .handler(async ({ context, input, errors }) =>
      unwrapOrThrowORPC(
        await context.cradle.scopes.move(input, {
          kind: "person",
          id: context.user.id,
          name: context.user.name || context.user.email,
        }),
        errors,
      ),
    ),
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
    .input(ScopeRef)
    .output(ScopeOwnedObjectsDto)
    .handler(async ({ context, input, errors }) => {
      unwrapOrThrowORPC(await context.cradle.scopes.get(input.scopeId), errors);
      return context.cradle.scopes.ownedObjects(input.scopeId);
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
          await context.cradle.scopes.create(input, {
            actor: {
              kind: "person",
              id: context.user.id,
              name: context.user.name || context.user.email,
            },
          }),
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
          await context.cradle.scopes.update(input.scopeId, {
            name: input.name,
            color: input.color,
          }),
          errors,
        ),
      ),
    ),
  setDefaultAgent: authenticatedProcedure
    .errors(scopeErrors)
    .input(ScopeDefaultAgentInput)
    .output(ScopeDto)
    .handler(async ({ context, input, errors }) =>
      toScopeDto(
        unwrapOrThrowORPC(
          await context.cradle.scopes.setDefaultAgent(
            input.scopeId,
            input.agentId,
            {
              kind: "person",
              id: context.user.id,
              name: context.user.name || context.user.email,
            },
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
          await context.cradle.scopes.delete(input.scopeId),
          errors,
        ),
      ),
    ),
};
