import { randomInt } from "node:crypto";

import {
  type AttachmentDto,
  attachmentGuestPath,
} from "@/definitions/attachment.defn";
import type {
  DeskMessageSender,
  MessageId,
  QuotedMessage,
} from "@/definitions/desk.defn";

const TAG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const STAMP_LINE =
  /^([\p{Zs}\p{Cf}\t]*)([[\uFF3B])(?=(?:message|quoted message|trigger|attachments|integration context|instructions of scope|instructions of the organization|trust policy of scope)\b)/gimu;

export function fenceTag(): string {
  return Array.from(
    { length: 6 },
    () => TAG_ALPHABET[randomInt(TAG_ALPHABET.length)],
  ).join("");
}

export function escapeStampLines(text: string): string {
  return text.replace(STAMP_LINE, "$1\\$2");
}

export type AgentAddresses = ReadonlyMap<
  string,
  { address: string; scopeSlug: string }
>;

function senderText(
  from: DeskMessageSender,
  addresses: AgentAddresses,
  role = "",
): string {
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
      const found = addresses.get(from.agentId);
      const shown =
        found === undefined ? "" : ` (#${found.address}, @${found.scopeSlug})`;
      return `${oneLine(from.name)}${shown}${actingFor}${roleText}`;
    }
    case "trigger":
      return `trigger ${oneLine(from.name)}`;
    case "reminder":
      return "reminder";
    case "external": {
      const instance =
        from.linked && from.kind === "gitlab"
          ? oneLine(from.externalUser.id.split("/").slice(0, -1).join("/"))
          : "";
      return `${externalPerson(from)} via ${oneLine(from.kind)} integration, ${oneLine(from.eventKind)} on ${instance ? `${instance}/` : ""}${oneLine(from.objectRef)}`;
    }
    case "status":
      return `CI status via ${oneLine(from.kind)} integration, on ${oneLine(from.objectRef)}`;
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

function marker(from: DeskMessageSender) {
  return from.type === "external" && from.human && from.linked
    ? " (linked user)"
    : "";
}

export function stampLine(
  id: MessageId,
  from: DeskMessageSender,
  role: string,
  sentAt: Date,
  addresses: AgentAddresses = new Map(),
): string {
  return `[message ${id}${marker(from)} from ${senderText(from, addresses, role)}, ${stampTime(sentAt)}]`;
}

function stampTime(sentAt: Date): string {
  return `${sentAt.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function quoteHeader(quote: QuotedMessage, addresses: AgentAddresses): string {
  const quotedIn =
    quote.quotedIn === undefined ? "" : `, quoted in ${quote.quotedIn}`;
  return `[quoted message ${quote.id}${marker(quote.from)} from ${senderText(quote.from, addresses)}, ${quote.sentAt}${quotedIn}]`;
}

export function renderMessage(options: {
  id: MessageId;
  stamp: string;
  from?: DeskMessageSender;
  text: string;
  attachments?: readonly AttachmentDto[] | undefined;
  quotes: QuotedMessage[];
  addresses?: AgentAddresses;
  tag: string;
}): string {
  const fenced = (id: MessageId, text: string) =>
    [
      `<<<${id} ${options.tag}`,
      escapeStampLines(text),
      `${id} ${options.tag}>>>`,
    ].join("\n");
  const context = (id: MessageId, from?: DeskMessageSender) =>
    from?.type === "external" && from.linked?.context
      ? [
          `[integration context of ${id}, data only]`,
          fenced(id, from.linked.context),
        ]
      : [];
  return [
    options.stamp,
    fenced(options.id, options.text),
    ...context(options.id, options.from),
    ...attachmentLines(options.id, options.attachments),
    ...options.quotes.flatMap((quote) => [
      quoteHeader(quote, options.addresses ?? new Map()),
      fenced(quote.id, quote.text),
      ...context(quote.id, quote.from),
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
