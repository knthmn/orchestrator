import * as z from "zod";

import {
  ExternalUser,
  INTEGRATION_ANCESTORS_MAX,
  INTEGRATION_EVENTS_MAX,
  INTEGRATION_FIELD_MAX_LENGTH,
} from "@/definitions/integration.defn";
import {
  type InboundDetails,
  InboundReason,
} from "@/definitions/integrationEvent.defn";
import { SECRET_VALUE_MAX_LENGTH } from "@/definitions/secret.defn";
import { TRIGGER_MESSAGE_MAX_LENGTH } from "@/definitions/trigger.defn";
import { type CiSignal, parseCiSignals } from "@/server/integrations/ci";
import {
  HandlerError,
  type HandlerResponse,
  parseStateAndResponse,
} from "@/server/triggers/handlerSandbox";

const Field = z.string().trim().min(1).max(INTEGRATION_FIELD_MAX_LENGTH);

const InboundEventSchema = z.strictObject({
  externalUser: z.strictObject(ExternalUser.shape),
  objectRef: Field,
  parentRef: Field.exactOptional(),
  ancestorRefs: z.array(Field).max(INTEGRATION_ANCESTORS_MAX).exactOptional(),
  kind: Field,
  text: z.string().trim().min(1).max(TRIGGER_MESSAGE_MAX_LENGTH),
  mention: z.boolean().exactOptional(),
  ownedOnly: z.boolean().exactOptional(),
  commentId: Field.exactOptional(),
  comment: z
    .strictObject({
      mergeRequestId: z.number().int().positive().exactOptional(),
      body: z.string().max(TRIGGER_MESSAGE_MAX_LENGTH),
      context: z.string().max(TRIGGER_MESSAGE_MAX_LENGTH),
      created: Field,
    })
    .exactOptional(),
});
export type InboundEvent = z.infer<typeof InboundEventSchema>;

export type InboundResult = {
  events: InboundEvent[];
  skippedCommentId?: string;
  ci: CiSignal[];
  routingKey: string | undefined;
  signingSecret: string | undefined;
  state: { value: unknown } | undefined;
  response: HandlerResponse | null;
};

export function parseInboundResult(value: unknown): InboundResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HandlerError(
      "handle must return an object like { events: [{ externalUser: { id }, objectRef, kind, text }], state: {…} }.",
    );
  }
  const raw = "events" in value ? value.events : [];
  if (!Array.isArray(raw)) throw new HandlerError("events must be an array.");
  if (raw.length > INTEGRATION_EVENTS_MAX) {
    throw new HandlerError(
      `handle can return at most ${String(INTEGRATION_EVENTS_MAX)} events.`,
    );
  }
  const events = raw.map((item: unknown, index) => {
    const parsed = InboundEventSchema.safeParse(item);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.map(String).join(".") ?? "";
      throw new HandlerError(
        `events[${String(index)}]${path === "" ? "" : `.${path}`}: ${issue?.message ?? "invalid"}. An event has only externalUser { id, handle?, displayName? }, objectRef, parentRef?, ancestorRefs?, kind, text, commentId?, comment?, mention? and ownedOnly?; the server chooses who receives it.`,
      );
    }
    return parsed.data;
  });
  const signingSecret =
    "signingSecret" in value ? value.signingSecret : undefined;
  // Validates the type and length of a returned signing secret; it is not compared with a stored secret.
  // bearer:disable javascript_lang_observable_timing
  if (
    signingSecret !== undefined &&
    (typeof signingSecret !== "string" ||
      signingSecret.trim() === "" ||
      signingSecret.length > SECRET_VALUE_MAX_LENGTH)
  ) {
    throw new HandlerError(
      `signingSecret must be a string of 1 to ${String(SECRET_VALUE_MAX_LENGTH)} characters.`,
    );
  }
  const rawKey = "routingKey" in value ? value.routingKey : undefined;
  const routingKey =
    typeof rawKey === "number" && Number.isSafeInteger(rawKey)
      ? String(rawKey)
      : rawKey;
  if (
    routingKey !== undefined &&
    (typeof routingKey !== "string" ||
      routingKey.trim() === "" ||
      routingKey.length > INTEGRATION_FIELD_MAX_LENGTH)
  ) {
    throw new HandlerError(
      `routingKey must be a string of 1 to ${String(INTEGRATION_FIELD_MAX_LENGTH)} characters, or an integer.`,
    );
  }
  return {
    events,
    ...("skippedCommentId" in value &&
    typeof value.skippedCommentId === "string"
      ? { skippedCommentId: Field.parse(value.skippedCommentId) }
      : {}),
    ci: parseCiSignals("ci" in value ? value.ci : undefined),
    routingKey,
    signingSecret,
    ...parseStateAndResponse(value),
  };
}

function clip(
  value: unknown,
  redact: (text: string) => string,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = redact(value)
    .replaceAll("\u0000", "")
    .trim()
    .slice(0, INTEGRATION_FIELD_MAX_LENGTH)
    .toWellFormed()
    .trim();
  return text === "" ? undefined : text;
}

export function readInboundRecord(
  value: unknown,
  redact: (text: string) => string,
): InboundDetails {
  if (typeof value !== "object" || value === null) return {};
  const record = value as Record<string, unknown>;
  const user = (record["externalUser"] ?? {}) as Record<string, unknown>;
  const id = clip(user["id"], redact);
  const handle = clip(user["handle"], redact);
  const displayName = clip(user["displayName"], redact);
  const objectRef = clip(record["objectRef"], redact);
  const objectLabel = clip(record["objectLabel"], redact);
  const reason = InboundReason.safeParse(record["reason"]);
  return {
    ...(id === undefined
      ? {}
      : {
          externalUser: {
            id,
            ...(handle === undefined ? {} : { handle }),
            ...(displayName === undefined ? {} : { displayName }),
          },
        }),
    ...(objectRef === undefined ? {} : { objectRef }),
    ...(objectLabel === undefined ? {} : { objectLabel }),
    ...(reason.success ? { reason: reason.data } : {}),
  };
}
