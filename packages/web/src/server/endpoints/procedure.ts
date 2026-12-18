import { ORPCError } from "@orpc/client";
import { os, ValidationError } from "@orpc/server";

import type { Cradle } from "@/server/cradle";

const baseProcedure = os
  .errors({
    UNAUTHORIZED: {},
    FORBIDDEN: {},
  })
  .$context<{ headers: Headers; cradle: Cradle }>();

const loggingMiddleware = baseProcedure.middleware(
  async ({ next, context }) => {
    try {
      return await next();
    } catch (error) {
      if (error instanceof ORPCError && error.status < 500) {
        context.cradle.logger.warn(error);
        throw error;
      }

      context.cradle.logger.error(error);

      if (
        error instanceof ORPCError &&
        error.code === "INTERNAL_SERVER_ERROR" &&
        error.cause instanceof ValidationError
      ) {
        context.cradle.logger.error(error.cause);
        throw new ORPCError("OUTPUT_VALIDATION_FAILED", {
          cause: error.cause,
        });
      }

      throw error;
    }
  },
);

export const authMiddleware = baseProcedure.middleware(
  async ({ context, next, errors }) => {
    const authState = await context.cradle.auth.api.getSession({
      headers: context.headers,
    });

    if (!authState) {
      throw errors.UNAUTHORIZED();
    }

    return await next({
      context: { ...context, ...authState },
    });
  },
);

export const commonProcedure = baseProcedure.use(loggingMiddleware);
export const authenticatedProcedure = commonProcedure.use(authMiddleware);
export const credentialProcedure = baseProcedure
  .use(async ({ next, context, path }) => {
    try {
      return await next();
    } catch (error) {
      const status = error instanceof ORPCError ? error.status : 500;
      context.cradle.logger.warn(
        { path, status },
        "Credential operation failed",
      );
      throw error;
    }
  })
  .use(authMiddleware);

/** The oRPC errors of `AgentSessionError`, for procedures that use agent sessions. */
export const sessionErrors = {
  SESSION_NOT_FOUND: { status: 404 },
  SESSION_LOCKED: { status: 409 },
};

export function personActor(user: { id: string; name: string; email: string }) {
  return {
    kind: "person" as const,
    id: user.id,
    name: user.name || user.email,
  };
}
