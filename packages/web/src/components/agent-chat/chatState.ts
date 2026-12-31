import type {
  AssistantMessage,
  Message,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import type {
  EntryId,
  EntryRecord,
  RunFailure,
  TaskId,
} from "@earendil-works/pi-durable";

import {
  type ConversationHistory,
  contentText,
} from "@/definitions/agentSession.defn";
import type { MessageAttachment } from "@/definitions/attachment.defn";
import {
  DESK_MESSAGE_KIND,
  DeskMessageData,
  type DeskMessageSender,
  type DeskQueuedMessage,
  type DeskUpdate,
  SEND_MESSAGE_TOOL,
  SentMessageDetails,
  messageBody,
  type QuotedMessage,
} from "@/definitions/desk.defn";
import { isBlankAnswerText } from "@/definitions/emptyAnswer.defn";
import {
  SUBAGENT_REPORT_KIND,
  SubagentReportData,
} from "@/definitions/subagent.defn";

/** What the chat knows about a desk, built from its updates. */
export type ChatState = {
  /** False until the first update. */
  loaded: boolean;
  entries: EntryRecord[];
  windowStart: EntryId | undefined;
  hasEarlier: boolean;
  /** The answer being written, as last committed. */
  live: AssistantMessage | undefined;
  /** Whether the agent works on a run. */
  running: boolean;
  queue: DeskQueuedMessage[];
  /** The attempt the model is retrying after a failed request. */
  retry: { attempt: number } | undefined;
  /** Whether a run ended since the page connected, so the status can say how. */
  runEnded: boolean;
  /** Why the last run ended without an answer while the page was open, other than by Stop. */
  failure: RunFailure | undefined;
  pastFailure: TaskId | undefined;
  /** Submissions the updates have shown, to tell when a sent message arrived. */
  seenSubmissions: number[];
};

export const initialChatState: ChatState = {
  loaded: false,
  entries: [],
  windowStart: undefined,
  hasEarlier: false,
  live: undefined,
  running: false,
  queue: [],
  retry: undefined,
  runEnded: false,
  failure: undefined,
  pastFailure: undefined,
  seenSubmissions: [],
};

export function applyUpdate(state: ChatState, update: DeskUpdate): ChatState {
  const { live } = update;
  const base = update.reset ? initialChatState : state;
  const newest = base.entries.at(-1)?.id ?? 0;
  const entries = update.replace
    ? update.entries
    : [...base.entries, ...update.entries.filter((entry) => entry.id > newest)];
  const running = live.run !== undefined;
  const pastFailure =
    update.reset || running ? live.runFailure?.taskId : base.pastFailure;
  const failure =
    live.runFailure === undefined ||
    live.runFailure.taskId === pastFailure ||
    live.runFailure.reason === "aborted"
      ? undefined
      : live.runFailure;
  const shown = [
    ...update.queue.map((item) => item.submissionId),
    ...(live.run?.inputs ?? []),
    ...(live.runFailure?.inputs ?? []),
  ].filter((id) => !base.seenSubmissions.includes(id));
  const generation = live.generation;
  return {
    loaded: true,
    entries,
    windowStart: update.replace ? update.entries[0]?.id : base.windowStart,
    hasEarlier: update.replace ? update.hasEarlier : base.hasEarlier,
    live: generation?.message,
    running,
    queue: update.queue,
    retry:
      generation?.retry === undefined
        ? undefined
        : { attempt: generation.attempt },
    runEnded: !update.reset && (base.runEnded || base.running) && !running,
    failure,
    pastFailure,
    seenSubmissions:
      shown.length === 0
        ? base.seenSubmissions
        : [...base.seenSubmissions, ...new Set(shown)],
  };
}

export function prependHistory(
  state: ChatState,
  before: EntryId,
  history: ConversationHistory,
): ChatState {
  if (state.entries[0]?.id !== before) return state;
  return {
    ...state,
    entries: [
      ...history.entries.filter((entry) => entry.id < before),
      ...state.entries,
    ],
    hasEarlier: history.hasEarlier,
  };
}

export function windowOffset(
  state: ChatState,
  messages: readonly ChatMessage[],
): number {
  const start = state.windowStart;
  if (start === undefined) return 0;
  const index = messages.findIndex((message) => {
    const id = /^entry-(\d+)/.exec(message.key)?.[1];
    return id === undefined || Number(id) >= start;
  });
  return index >= 0 ? index : messages.length;
}

export function deskMessageIds(entries: readonly EntryRecord[]): string[] {
  return entries.flatMap((entry) => {
    if (entry.kind !== DESK_MESSAGE_KIND) return [];
    const id = DeskMessageData.safeParse(entry.data).data?.id;
    return id === undefined ? [] : [id];
  });
}

/** One message as the chat shows it. */
export type ChatMessage =
  | {
      role: "user";
      key: string;
      text: string;
      from: Exclude<DeskMessageSender, { type: "agent" }> | undefined;
      sentAt: string | undefined;
      quotes: QuotedMessage[];
      attachments: MessageAttachment[];
    }
  | {
      role: "agent";
      key: string;
      text: string;
      from: Extract<DeskMessageSender, { type: "agent" }>;
      sentAt: string | undefined;
      quotes: QuotedMessage[];
      attachments: MessageAttachment[];
    }
  | {
      role: "sent";
      key: string;
      to: string;
      toScope: boolean;
      text: string;
      quotes: string[];
      attachments: MessageAttachment[];
      status: "sending" | "sent" | "failed";
      error: string | undefined;
    }
  | {
      role: "assistant";
      key: string;
      text: string;
      parts: AssistantPart[];
      toolCalls: number;
      sentAt: string | undefined;
      /** `interrupted`: a restart cut the answer off, and the next one starts it again. */
      status: "writing" | "done" | "stopped" | "interrupted" | "error";
    }
  | {
      role: "subagent";
      key: string;
      name: string;
      status: "answered" | "failed";
      text: string;
    };

export type ToolCallStatus = "running" | "done" | "failed" | "stopped";

export type AssistantPart =
  | { type: "thinking"; text: string }
  | { type: "text"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      input: Record<string, unknown>;
      status: ToolCallStatus;
      output: string | undefined;
    };

/** The conversation's messages, oldest first, with the answer being written last. */
export function chatMessages(state: ChatState): ChatMessage[] {
  const toolResults = new Map(
    state.entries.flatMap((entry) => {
      const model = entry.model?.[0];
      return model?.role === "toolResult"
        ? [[model.toolCallId, model] as const]
        : [];
    }),
  );
  const messages = state.entries.flatMap((entry): ChatMessage[] => {
    const model = entry.model?.[0];
    if (model === undefined) return [];
    const key = `entry-${String(entry.id)}`;
    if (entry.kind === DESK_MESSAGE_KIND || entry.kind === "pi.user") {
      const data =
        entry.kind === DESK_MESSAGE_KIND
          ? DeskMessageData.safeParse(entry.data).data
          : undefined;
      const text = messageBody(messageText(model), data);
      const quotes = data?.quotes ?? [];
      const attachments = data?.attachments ?? [];
      if (data?.from.type === "agent") {
        return [
          {
            role: "agent",
            key,
            text,
            from: data.from,
            sentAt: data.sentAt,
            quotes,
            attachments,
          },
        ];
      }
      return [
        {
          role: "user",
          key,
          text,
          from: data?.from,
          sentAt: data?.sentAt,
          quotes,
          attachments,
        },
      ];
    }
    if (entry.kind === SUBAGENT_REPORT_KIND) {
      const data = SubagentReportData.safeParse(entry.data).data;
      return [
        {
          role: "subagent",
          key,
          name: data?.name ?? "",
          status: data?.status ?? "answered",
          text: data?.text ?? "",
        },
      ];
    }
    if (entry.kind === "pi.assistant" && model.role === "assistant") {
      return [
        assistantMessage(key, model, toolResults),
        ...sentMessages(key, model, toolResults),
      ];
    }
    return [];
  });
  if (state.live !== undefined) {
    messages.push(assistantMessage("live", state.live, toolResults));
  }
  return messages.flatMap((message, index): ChatMessage[] => {
    if (message.role !== "assistant") return [message];
    let nextIndex = index + 1;
    while (messages[nextIndex]?.role === "sent") nextIndex++;
    const next = messages[nextIndex];
    const continued =
      next?.role === "assistant" || (next === undefined && state.running);
    // A failed attempt that the model retried is not the answer.
    if (message.status === "error" && continued) return [];
    if (
      message.status === "done" &&
      !message.parts.some((part) => part.type !== "thinking")
    ) {
      return [];
    }
    if (message.status === "stopped" && continued) {
      return [{ ...message, status: "interrupted" }];
    }
    return [message];
  });
}

function assistantMessage(
  key: string,
  message: AssistantMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
): Extract<ChatMessage, { role: "assistant" }> {
  const parts = assistantParts(message, toolResults);
  return {
    role: "assistant",
    key,
    text: parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n"),
    parts,
    toolCalls: message.content.filter((block) => block.type === "toolCall")
      .length,
    sentAt:
      message.timestamp > 0
        ? new Date(message.timestamp).toISOString()
        : undefined,
    status: assistantStatus(message.stopReason),
  };
}

function assistantParts(
  message: AssistantMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
): AssistantPart[] {
  const parts: AssistantPart[] = [];
  const unresolved: ToolCallStatus = [
    "pending",
    "deferred",
    "toolUse",
  ].includes(message.stopReason)
    ? "running"
    : "stopped";
  for (const block of message.content) {
    const last = parts.at(-1);
    if (block.type === "thinking") {
      if (block.redacted === true || block.thinking === "") continue;
      if (last?.type === "thinking") {
        last.text = `${last.text}\n\n${block.thinking}`;
      } else {
        parts.push({ type: "thinking", text: block.thinking });
      }
    } else if (block.type === "text") {
      if (isBlankAnswerText(block.text)) continue;
      if (last?.type === "text") {
        last.text += block.text;
      } else {
        parts.push({ type: "text", text: block.text });
      }
    } else if (block.type === "toolCall" && block.name !== SEND_MESSAGE_TOOL) {
      const result = toolResults.get(block.id);
      parts.push({
        type: "tool",
        id: block.id,
        name: block.name,
        input: block.arguments,
        status:
          result === undefined
            ? unresolved
            : result.isError
              ? "failed"
              : "done",
        output: result === undefined ? undefined : messageText(result),
      });
    }
  }
  return parts;
}

function sentMessages(
  key: string,
  message: AssistantMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
): Extract<ChatMessage, { role: "sent" }>[] {
  if (message.stopReason !== "toolUse") return [];
  return message.content.flatMap((block) => {
    if (block.type !== "toolCall" || block.name !== SEND_MESSAGE_TOOL) {
      return [];
    }
    const { to, scope, text, quote } = block.arguments;
    const recipient = typeof to === "string" ? to : scope;
    if (typeof recipient !== "string" || typeof text !== "string") return [];
    const quotes = Array.isArray(quote)
      ? quote.filter((id): id is string => typeof id === "string")
      : [];
    const trimmed = text.trim();
    const result = toolResults.get(block.id);
    const details = SentMessageDetails.safeParse(result?.details).data;
    return [
      {
        role: "sent",
        key: `${key}-${block.id}`,
        to: recipient,
        toScope: typeof to !== "string",
        text: details?.text ?? trimmed,
        quotes: details?.quotes ?? quotes,
        attachments: details?.attachments ?? [],
        status:
          result === undefined ? "sending" : result.isError ? "failed" : "sent",
        error: result?.isError === true ? messageText(result) : undefined,
      },
    ];
  });
}

function assistantStatus(
  stopReason: AssistantMessage["stopReason"],
): Extract<ChatMessage, { role: "assistant" }>["status"] {
  switch (stopReason) {
    case "pending":
    case "deferred":
      return "writing";
    case "aborted":
      return "stopped";
    case "error":
      return "error";
    default:
      return "done";
  }
}

function messageText(message: Message): string {
  return contentText(message.content);
}

export function latestModel(
  state: ChatState,
): { model: string; provider: string } | undefined {
  for (let index = state.entries.length - 1; index >= 0; index--) {
    const model = state.entries[index]?.model?.[0];
    if (model?.role === "assistant" && model.stopReason !== "error") {
      return { model: model.model, provider: model.provider };
    }
  }
  return undefined;
}
