import { useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";

import { TRIGGER_SECRETS_MAX } from "@/definitions/trigger.defn";
import type { orpc } from "@/lib/orpc";

export type FieldKey =
  | "name"
  | "targets"
  | "schedule"
  | "signing"
  | "maxBody"
  | "maxRate"
  | "content"
  | "hosts"
  | "secrets";

export type FormErrors = Partial<Record<FieldKey | "other", string>>;

export type SaveError = Parameters<
  NonNullable<
    NonNullable<
      Parameters<typeof orpc.triggers.create.mutationOptions>[0]
    >["onError"]
  >
>[0];

export function useSaveErrors() {
  const { t } = useLingui();
  return (error: SaveError | null): FormErrors => {
    if (error === null) return {};
    const other = t`It could not be saved. Try again.`;
    if (!isDefinedError(error)) return { other };
    switch (error.code) {
      case "NAME_TAKEN":
        return { name: t`Another trigger already has this name.` };
      case "INVALID_HANDLER": {
        const detail = error.data.message;
        return { content: t`The handler does not load: ${detail}` };
      }
      case "INVALID_SCHEDULE": {
        const detail = error.data.message;
        return { schedule: t`The cron expression is not valid: ${detail}` };
      }
      case "INVALID_HOST": {
        const host = error.data.host;
        return {
          hosts: t`${host} is not an allowed host. Enter public host names such as api.github.com, without a scheme, path, IP address or internal name.`,
        };
      }
      case "INVALID_TIME_ZONE":
        return { schedule: t`Choose a time zone.` };
      case "RUN_AT_IN_PAST":
        return { schedule: t`Choose a time in the future.` };
      case "AGENT_ARCHIVED":
        return {
          targets: t`An archived agent cannot be woken. Revive it or remove it.`,
        };
      case "OWNED_BY_AGENT":
        return {
          other: t`This trigger belongs to an agent, so only that agent can change it.`,
        };
      case "SECRET_NOT_FOUND": {
        const key = error.data.key;
        return { secrets: t`The shared secret ${key} no longer exists.` };
      }
      case "SIGNING_KEY_AS_SECRET": {
        const key = error.data.key;
        return {
          secrets: t`${key} is the signing key, which the handler reads as trigger.signingSecret. Remove it from the secrets or choose another signing key.`,
        };
      }
      case "SECRET_NAME_CONFLICT": {
        const key = error.data.key;
        return { secrets: t`Two secrets are named ${key}. Remove one.` };
      }
      case "TOO_MANY_SECRETS": {
        const max = TRIGGER_SECRETS_MAX;
        return { secrets: t`A trigger can read at most ${max} secrets.` };
      }
      default:
        return { other };
    }
  };
}
