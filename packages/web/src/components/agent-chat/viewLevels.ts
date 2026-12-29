import type { ViewLevel } from "@/definitions/agent.defn";
import {
  isExternalData,
  type DeskMessageSender,
} from "@/definitions/desk.defn";

import type { ChatMessage } from "./chatState";

export type FoldSender =
  | { type: "sender"; from: DeskMessageSender }
  | { type: "subagent"; name: string };

type FoldMember = { index: number; message: ChatMessage };

export type ViewRow =
  | { type: "message"; key: string; index: number; message: ChatMessage }
  | {
      type: "fold";
      key: string;
      members: FoldMember[];
      senders: FoldSender[];
      messages: number;
      toolCalls: number;
      first: string | undefined;
      last: string | undefined;
      running:
        | Extract<ChatMessage, { role: "assistant" }>["parts"][number]
        | undefined;
    };

const RANK: Record<ViewLevel, number> = { people: 0, team: 1, all: 2 };

function isReply(message: ChatMessage): boolean {
  return (
    message.role === "assistant" &&
    message.status === "done" &&
    message.toolCalls === 0 &&
    message.text !== ""
  );
}

function isPerson(from: DeskMessageSender | undefined) {
  return (
    from === undefined ||
    from.type === "user" ||
    (from.type === "external" && !isExternalData(from))
  );
}

export function entryLevel(message: ChatMessage): ViewLevel {
  switch (message.role) {
    case "user":
      return isPerson(message.from) ? "people" : "team";
    case "agent":
    case "subagent":
    case "sent":
      return "team";
    case "assistant":
      return isReply(message) ? "people" : "all";
  }
}

function messageKey(index: number): string {
  return `message-${String(index)}`;
}

export function viewRows(
  messages: readonly ChatMessage[],
  level: ViewLevel,
  running: boolean,
  keyOffset = 0,
): ViewRow[] {
  const rows: ViewRow[] = [];
  let hidden: FoldMember[] = [];
  const flush = (isLast: boolean) => {
    if (hidden.length === 0) return;
    const previous = rows.at(-1);
    rows.push(foldRow(hidden, previous?.key ?? "start", isLast && running));
    hidden = [];
  };
  messages.forEach((message, index) => {
    if (RANK[entryLevel(message)] <= RANK[level]) {
      flush(false);
      rows.push({
        type: "message",
        key: messageKey(index - keyOffset),
        index,
        message: level === "all" ? message : withoutThinking(message),
      });
    } else {
      hidden.push({ index, message });
    }
  });
  flush(true);
  return rows;
}

function withoutThinking(message: ChatMessage): ChatMessage {
  if (message.role !== "assistant") return message;
  return {
    ...message,
    parts: message.parts.filter((part) => part.type !== "thinking"),
  };
}

function foldRow(
  members: FoldMember[],
  after: string,
  running: boolean,
): Extract<ViewRow, { type: "fold" }> {
  const counts = new Map<string, { sender: FoldSender; count: number }>();
  let messages = 0;
  let toolCalls = 0;
  const times: string[] = [];
  for (const { message } of members) {
    const sender = foldSender(message);
    if (sender !== undefined) {
      messages++;
      const id = JSON.stringify(sender);
      const counted = counts.get(id);
      if (counted === undefined) counts.set(id, { sender, count: 1 });
      else counted.count++;
    }
    if (message.role === "assistant") toolCalls += message.toolCalls;
    if ("sentAt" in message && message.sentAt !== undefined) {
      times.push(message.sentAt);
    }
  }
  const last = members.at(-1)?.message;
  const current =
    running && last?.role === "assistant"
      ? last.parts.findLast(
          (part) => part.type === "tool" && part.status === "running",
        )
      : undefined;
  times.sort();
  return {
    type: "fold",
    key: `fold-after-${after}`,
    members,
    senders: [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .map((item) => item.sender),
    messages,
    toolCalls,
    first: times[0],
    last: times.at(-1),
    running: running ? (current ?? { type: "text", text: "" }) : undefined,
  };
}

function foldSender(message: ChatMessage): FoldSender | undefined {
  switch (message.role) {
    case "user":
      return !message.from || isPerson(message.from)
        ? undefined
        : { type: "sender", from: message.from };
    case "agent":
      return { type: "sender", from: message.from };
    case "subagent":
      return { type: "subagent", name: message.name };
    case "sent":
    case "assistant":
      return undefined;
  }
}

export function rowKeyFor(
  rows: readonly ViewRow[],
  index: number,
): string | undefined {
  for (const row of rows) {
    if (row.type === "message" && row.index === index) return row.key;
    if (
      row.type === "fold" &&
      row.members.some((member) => member.index === index)
    ) {
      return row.key;
    }
  }
  return undefined;
}

export function firstIndex(row: ViewRow): number | undefined {
  return row.type === "message" ? row.index : row.members[0]?.index;
}
