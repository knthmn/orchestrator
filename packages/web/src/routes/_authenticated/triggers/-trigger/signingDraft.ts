import type {
  SigningSecretChoice,
  WebhookDto,
} from "@/definitions/trigger.defn";

import { isSecretValue } from "./secretDraft";

const KEY_BYTES = 32;

export type SigningMode =
  | "keep"
  | "generate"
  | "enter"
  | "later"
  | "shared"
  | "none";

export interface SigningDraft {
  mode: SigningMode;
  value: string;
  sharedKey: string | null;
}

export function readSigning(
  webhook: WebhookDto | null | undefined,
  addKey: boolean,
): SigningDraft {
  const mode =
    webhook == null
      ? "generate"
      : webhook.signingState === "missing"
        ? addKey
          ? "enter"
          : "later"
        : "keep";
  return { mode, value: "", sharedKey: null };
}

export function readTakeOverSigning(webhook: WebhookDto | null): SigningDraft {
  return webhook?.signing === "none"
    ? { mode: "none", value: "", sharedKey: null }
    : {
        mode: "shared",
        value: "",
        sharedKey:
          webhook?.signingSecretDeleted === true
            ? null
            : (webhook?.signingSecretKey ?? null),
      };
}

export function signingProblem(
  draft: SigningDraft,
): "value" | "shared" | undefined {
  if (draft.mode === "enter" && !isSecretValue(draft.value)) return "value";
  return draft.mode === "shared" && draft.sharedKey === null
    ? "shared"
    : undefined;
}

export function generateSigningKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export function writeSigning(
  draft: SigningDraft,
  isNew: boolean,
): SigningSecretChoice | undefined {
  switch (draft.mode) {
    case "keep":
      return undefined;
    case "generate":
      return { type: "private", value: generateSigningKey() };
    case "enter":
      return { type: "private", value: draft.value.trim() };
    case "later":
      return isNew ? { type: "private" } : undefined;
    case "shared":
      return draft.sharedKey === null
        ? undefined
        : { type: "existing", key: draft.sharedKey };
    case "none":
      return { type: "none" };
  }
}
