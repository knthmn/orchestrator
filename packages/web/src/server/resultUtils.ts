import type { Result } from "neverthrow";

/**
 * Unwraps a service `Result` for an oRPC handler: returns the value or throws
 * the procedure's declared oRPC error with matching `type` and `data`.
 */
export const unwrapOrThrowORPC = <TValue, TError extends AnyServiceError>(
  result: Result<TValue, TError>,
  errors: ErrorConstructors<TError>,
): TValue => {
  if (result.isOk()) {
    return result.value;
  }

  const { type, data } = result.error;

  throw errors[type as TError["type"]]({ data } as never);
};

type DataOf<TError> = TError extends { data: infer TData } ? TData : undefined;

type ErrorConstructors<TError extends AnyServiceError> = {
  [K in TError["type"]]: (options: {
    data: DataOf<Extract<TError, { type: K }>>;
  }) => Error;
};

type AnyServiceError = { type: string; data?: unknown };
