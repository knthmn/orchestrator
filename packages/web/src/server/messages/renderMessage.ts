import { randomInt } from "node:crypto";

import type {
  DeskMessageSender,
  MessageId,
  QuotedMessage,
} from "@/definitions/desk.defn";

const TAG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const STAMP_LINE =
  /^([\p{Zs}\p{Cf}\t]*)([[\uFF3B])(?=(?:message|quoted message|trigger)\b)/gimu;

export function fenceTag(): string {
  return Array.from(
    { length: 6 },
    () => TAG_ALPHABET[randomInt(TAG_ALPHABET.length)],
  ).join("");
}

export function escapeStampLines(text: string): string {
  return text.replace(STAMP_LINE, "$1\\$2");
}

function senderText(from: DeskMessageSender, role = ""): string {
  switch (from.type) {
    case "user":
      return personName(from.name);
    case "agent": {
      const actingFor =
        from.actingFor === undefined
          ? ""
          : ` for ${personName(from.actingFor.name)}`;
      const roleText = role === "" ? "" : `, ${oneLine(role)}`;
      return `${oneLine(from.name)} (@${from.slug})${actingFor}${roleText}`;
    }
    case "trigger":
      return `trigger ${oneLine(from.name)}`;
    case "external":
      return `${externalPerson(from)} via ${oneLine(from.kind)} integration, ${oneLine(from.eventKind)} on ${oneLine(from.objectRef)}`;
  }
}

function externalPerson(
  from: Extract<DeskMessageSender, { type: "external" }>,
): string {
  if (from.human !== undefined) return personName(from.human.name);
  const { id, handle, displayName } = from.externalUser;
  const shown = displayName ?? handle ?? id;
  const label =
    shown === id ? oneLine(id) : `${oneLine(shown)} (${oneLine(id)})`;
  return `external user ${label.replaceAll("(@", "(")}`;
}

export function stampLine(
  id: MessageId,
  from: DeskMessageSender,
  role = "",
): string {
  return `[message ${id} from ${senderText(from, role)}]`;
}

function quoteHeader(quote: QuotedMessage): string {
  const quotedIn =
    quote.quotedIn === undefined ? "" : `, quoted in ${quote.quotedIn}`;
  return `[quoted message ${quote.id} from ${senderText(quote.from)}, ${quote.sentAt}${quotedIn}]`;
}

export function renderMessage(options: {
  id: MessageId;
  stamp: string;
  text: string;
  quotes: QuotedMessage[];
  tag: string;
}): string {
  const fenced = (id: MessageId, text: string) =>
    [
      `<<<${id} ${options.tag}`,
      escapeStampLines(text),
      `${id} ${options.tag}>>>`,
    ].join("\n");
  return [
    options.stamp,
    fenced(options.id, options.text),
    ...options.quotes.flatMap((quote) => [
      quoteHeader(quote),
      fenced(quote.id, quote.text),
    ]),
  ].join("\n");
}

function oneLine(text: string): string {
  return text.replace(/[[\]\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim();
}

function personName(name: string): string {
  const cleaned = oneLine(name).replaceAll("(@", "(");
  return cleaned === "" ? "a user" : cleaned;
}
