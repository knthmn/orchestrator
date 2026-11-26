import { randomInt } from "node:crypto";

import {
  type AttachmentDto,
  attachmentGuestPath,
} from "@/definitions/attachment.defn";
import type {
  AnsweredQuestion,
  DeskMessageSender,
  MessageId,
  QuotedMessage,
} from "@/definitions/desk.defn";

const TAG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const STAMP_LINE =
  /^([\p{Zs}\p{Cf}\t]*)([[\uFF3B])(?=(?:message|quoted message|question|trigger|attachments)\b)/gimu;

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
      const roleText =
        role === "" ? "" : `, ${oneLine(role).replaceAll(",", " ")}`;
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
  answers?: string,
): string {
  const answer = answers === undefined ? "" : `, answer to question ${answers}`;
  return `[message ${id} from ${senderText(from, role)}${answer}]`;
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
  attachments?: readonly AttachmentDto[] | undefined;
  quotes: QuotedMessage[];
  answers?: AnsweredQuestion | undefined;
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
    ...attachmentLines(options.id, options.attachments),
    ...(options.answers === undefined
      ? []
      : [
          `[question ${options.answers.id} that you asked]`,
          [
            `<<<${options.answers.id} ${options.tag}`,
            escapeStampLines(options.answers.question),
            `${options.answers.id} ${options.tag}>>>`,
          ].join("\n"),
        ]),
    ...options.quotes.flatMap((quote) => [
      quoteHeader(quote),
      fenced(quote.id, quote.text),
      ...attachmentLines(quote.id, quote.attachments),
    ]),
  ].join("\n");
}

function attachmentLines(
  id: MessageId,
  attachments: readonly AttachmentDto[] | undefined,
): string[] {
  if (attachments === undefined || attachments.length === 0) return [];
  return [
    `[attachments of ${id}]`,
    ...attachments.map(
      (attachment) =>
        `- ${oneLine(attachmentGuestPath(attachment))} (${oneLine(attachment.mimeType)}, ${formatSize(attachment.size)})`,
    ),
  ];
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const shown = value < 10 ? value.toFixed(1) : String(Math.round(value));
  return `${shown} ${units[unit] ?? "GB"}`;
}

function oneLine(text: string): string {
  return text.replace(/[[\]\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim();
}

function personName(name: string): string {
  const cleaned = oneLine(name).replaceAll("(@", "(").replaceAll(",", " ");
  return cleaned === "" ? "a user" : cleaned;
}
