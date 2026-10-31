export function errorText(error: unknown): string {
  if (error instanceof Error) {
    const cause =
      error.cause instanceof Error ? `: ${error.cause.message}` : "";
    return `${error.message}${cause}`;
  }
  return String(error);
}

const DETAIL_MAX_LENGTH = 500;

/** Replaces each secret with "[redacted]" and caps the length, for error text shown to users. */
export function redact(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret.length > 0) result = result.replaceAll(secret, "[redacted]");
  }
  return result.slice(0, DETAIL_MAX_LENGTH);
}
