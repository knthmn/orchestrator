import {
  SECRET_KEY_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
} from "@/definitions/secret.defn";
import type {
  PrivateSecretChanges,
  TriggerDto,
} from "@/definitions/trigger.defn";
import type { ProposedSecret } from "@/definitions/webhookProposal.defn";

export type SecretDraft =
  | {
      type: "private";
      id: string;
      name: string;
      setAt: Date;
      removed: boolean;
      value: string | null;
    }
  | { type: "shared"; id: string; name: string; removed: boolean }
  | { type: "new-private"; id: string; name: string; value: string }
  | { type: "new-shared"; id: string; name: string | null }
  | ProposedSecretDraft;

export interface ProposedSecretDraft {
  type: "proposed";
  id: string;
  name: string;
  description: string;
  value: string;
  isShared: boolean;
}

export type SecretProblem = "name" | "value" | "choose" | "duplicate";

export function readSecrets(trigger: TriggerDto | undefined): SecretDraft[] {
  if (trigger === undefined) return [];
  const signingKey = trigger.webhook?.signingSecretKey ?? null;
  return [
    ...trigger.privateSecrets
      .filter((secret) => secret.purpose === "handler")
      .map((secret) => ({
        type: "private" as const,
        id: `private-${secret.name}`,
        name: secret.name,
        setAt: secret.setAt,
        removed: false,
        value: null,
      })),
    ...trigger.secretKeys
      .filter((key) => key !== signingKey)
      .map((key) => ({
        type: "shared" as const,
        id: `shared-${key}`,
        name: key,
        removed: false,
      })),
  ];
}

export function readProposedSecrets(
  secrets: ProposedSecret[],
): ProposedSecretDraft[] {
  return secrets.map(({ name, description }) => ({
    type: "proposed",
    id: `proposed-${name}`,
    name,
    description,
    value: "",
    isShared: false,
  }));
}

function isRemoved(secret: SecretDraft): boolean {
  return "removed" in secret && secret.removed;
}

export function isSecretValue(value: string): boolean {
  const { length } = value.trim();
  return length >= SECRET_VALUE_MIN_LENGTH && length <= SECRET_VALUE_MAX_LENGTH;
}

export function findSecretProblem(
  secrets: SecretDraft[],
): { id: string; problem: SecretProblem } | undefined {
  const names = new Set<string>();
  for (const secret of secrets) {
    if (isRemoved(secret)) continue;
    const { id } = secret;
    const name = secret.name?.trim() ?? "";
    if (secret.type === "new-shared" && name === "")
      return { id, problem: "choose" };
    if (!SECRET_KEY_PATTERN.test(name)) return { id, problem: "name" };
    if (names.has(name)) return { id, problem: "duplicate" };
    names.add(name);
    if (
      (secret.type === "new-private" ||
        (secret.type === "proposed" && !secret.isShared) ||
        (secret.type === "private" && secret.value !== null)) &&
      !isSecretValue(secret.value ?? "")
    )
      return { id, problem: "value" };
  }
  return undefined;
}

export function writeSecrets(secrets: SecretDraft[]): {
  secretKeys: string[];
  privateSecrets: PrivateSecretChanges;
} {
  const set = secrets.flatMap((secret) =>
    secret.type === "new-private" ||
    (secret.type === "proposed" && !secret.isShared) ||
    (secret.type === "private" && !secret.removed && secret.value !== null)
      ? [{ name: secret.name.trim(), value: (secret.value ?? "").trim() }]
      : [],
  );
  const setNames = new Set(set.map((secret) => secret.name));
  return {
    secretKeys: secrets.flatMap((secret) =>
      (secret.type === "shared" && !secret.removed) ||
      secret.type === "new-shared" ||
      (secret.type === "proposed" && secret.isShared)
        ? (secret.name ?? [])
        : [],
    ),
    privateSecrets: {
      set,
      remove: secrets.flatMap((secret) =>
        secret.type === "private" &&
        secret.removed &&
        !setNames.has(secret.name)
          ? [secret.name]
          : [],
      ),
    },
  };
}

export function unsavedSecrets(secrets: SecretDraft[]): {
  added: string[];
  removed: string[];
} {
  return {
    added: secrets.flatMap((secret) =>
      secret.type === "new-private" ||
      secret.type === "new-shared" ||
      (secret.type === "private" && !secret.removed && secret.value !== null)
        ? secret.name?.trim() || []
        : [],
    ),
    removed: secrets.flatMap((secret) =>
      isRemoved(secret) ? (secret.name ?? []) : [],
    ),
  };
}
