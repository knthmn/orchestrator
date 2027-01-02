import { createHash } from "node:crypto";

import type { EntryRecord } from "@earendil-works/pi-durable";

import type { EntryTextType } from "@/server/database/durable.schema";

type EntryText = {
  readonly position: number;
  readonly type: EntryTextType;
  readonly tool: string | null;
  readonly path: string | null;
  readonly at: Date | null;
  readonly text: string;
};

type EntryImage = {
  readonly path: string;
  readonly hash: Buffer;
  readonly bytes: Buffer;
};

type SplitEntry = {
  readonly kind: string;
  readonly at: Date | null;
  readonly record: EntryRecord;
  readonly texts: readonly EntryText[];
  readonly images: readonly EntryImage[];
};

type Message = NonNullable<EntryRecord["model"]>[number];

export function splitEntry(entry: EntryRecord): SplitEntry {
  const texts: EntryText[] = [];
  const images: EntryImage[] = [];

  const takeText = (
    type: EntryTextType,
    tool: string | null,
    path: string,
    at: Date | null,
    text: string,
  ): string => {
    if (text === "") return text;
    const searchable = storableText(text);
    const exact = searchable === text;
    texts.push({
      position: texts.length,
      type,
      tool,
      path: exact ? path : null,
      at,
      text: searchable,
    });
    return exact ? "" : text;
  };

  const takeImage = (path: string, data: string): string => {
    const bytes = Buffer.from(data, "base64");
    if (data === "" || bytes.toString("base64") !== data) return data;
    images.push({
      path,
      hash: createHash("sha256").update(bytes).digest(),
      bytes,
    });
    return "";
  };

  const splitMessage = (message: Message, index: number): Message => {
    if (message.role === "system") return message;
    const at = messageTime(message);
    if (message.role === "assistant") {
      return {
        ...message,
        content: message.content.map((block, position) => {
          if (block.type === "text") {
            const path = `${String(index)}.${String(position)}`;
            return {
              ...block,
              text: takeText("assistant", null, path, at, block.text),
            };
          }
          if (block.type === "toolCall") {
            texts.push({
              position: texts.length,
              type: "tool_call",
              tool: storableText(block.name),
              path: null,
              at,
              text: storableText(argumentTexts(block.arguments).join("\n")),
            });
          }
          return block;
        }),
      };
    }
    const type = message.role === "toolResult" ? "tool_output" : "user";
    const tool =
      message.role === "toolResult" ? storableText(message.toolName) : null;
    if (typeof message.content === "string") {
      return {
        ...message,
        content: takeText(type, tool, String(index), at, message.content),
      } as Message;
    }
    return {
      ...message,
      content: message.content.map((block, position) => {
        const path = `${String(index)}.${String(position)}`;
        return block.type === "text"
          ? { ...block, text: takeText(type, tool, path, at, block.text) }
          : { ...block, data: takeImage(path, block.data) };
      }),
    };
  };

  const model = entry.model?.map(splitMessage);
  return {
    kind: storableText(entry.kind),
    at: messageTime(entry.model?.[0]),
    record: model === undefined ? entry : { ...entry, model },
    texts,
    images,
  };
}

export function joinEntry(
  record: EntryRecord,
  texts: readonly Pick<EntryText, "path" | "text">[],
  images: readonly Pick<EntryImage, "path" | "bytes">[],
): EntryRecord {
  for (const { path, text } of texts) {
    if (path !== null) restore(record, path, "text", text);
  }
  for (const { path, bytes } of images) {
    restore(record, path, "data", bytes.toString("base64"));
  }
  return record;
}

function restore(
  record: EntryRecord,
  path: string,
  field: "text" | "data",
  value: string,
): void {
  const [message, block] = path.split(".").map(Number);
  const target = record.model?.[message ?? 0] as
    | { content: string | Record<string, unknown>[] }
    | undefined;
  if (target === undefined) throw new Error(`No message at ${path}`);
  if (block === undefined) {
    target.content = value;
    return;
  }
  const content = target.content[block];
  if (typeof content !== "object") throw new Error(`No block at ${path}`);
  content[field] = value;
}

function messageTime(message: Message | undefined): Date | null {
  const at = new Date(message?.timestamp ?? Number.NaN);
  return Number.isNaN(at.getTime()) ? null : at;
}

function argumentTexts(root: unknown): string[] {
  const texts: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "string") texts.push(value);
    else if (typeof value === "number" || typeof value === "boolean")
      texts.push(String(value));
    else if (typeof value === "object" && value !== null) {
      for (const child of Object.values(value).reverse()) pending.push(child);
    }
  }
  return texts;
}

const storableText = (text: string): string =>
  text.replaceAll("\0", "").toWellFormed();
