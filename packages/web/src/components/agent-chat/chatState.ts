import type {
  AssistantMessage,
  Message,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import type {
  EntryRecord,
  MessageChange,
  SubmissionRecord,
} from "@earendil-works/pi-durable";
import * as z from "zod";

import { contentText } from "@/definitions/agentSession.defn";
import type { AttachmentDto } from "@/definitions/attachment.defn";
import {
  DESK_MESSAGE_KIND,
  type DeskEvent,
  DeskMessageData,
  type DeskMessageSender,
  type DeskQueuedMessage,
  SEND_MESSAGE_TOOL,
  messageBody,
  QuotedMessage,
  type AnsweredQuestion,
} from "@/definitions/desk.defn";
import { MESSAGE_PEOPLE_TOOL } from "@/definitions/peopleMessage.defn";
import { ASK_PEOPLE_TOOL } from "@/definitions/question.defn";
import {
  SUBAGENT_REPORT_KIND,
  SubagentReportData,
} from "@/definitions/subagent.defn";

/** What the chat knows about a desk, built from its event stream. */
export type ChatState = {
  /** False until the first snapshot. */
  loaded: boolean;
  entries: EntryRecord[];
  /** The answer being written, as last committed. */
  live: AssistantMessage | undefined;
  /** Whether the agent works on a run. */
  running: boolean;
  queue: DeskQueuedMessage[];
  /** The attempt the model is retrying after a failed request. */
  retry: { attempt: number } | undefined;
  /** Whether a run ended since the page connected, so the status can say how. */
  runEnded: boolean;
  /** Inputs that ended without an answer, other than by Stop, since the last run started. */
  failures: Extract<SubmissionRecord, { status: "unanswered" }>[];
  /** Submissions the stream has shown, to tell when a sent message arrived. */
  seenSubmissions: number[];
};

export const initialChatState: ChatState = {
  loaded: false,
  entries: [],
  live: undefined,
  running: false,
  queue: [],
  retry: undefined,
  runEnded: false,
  failures: [],
  seenSubmissions: [],
};

export function applyBatch(
  state: ChatState,
  batch: readonly DeskEvent[],
): ChatState {
  return batch.reduce(applyEvent, state);
}

export function applyEvent(state: ChatState, event: DeskEvent): ChatState {
  switch (event.type) {
    case "snapshot": {
      const message = event.generation?.message;
      return {
        ...initialChatState,
        loaded: true,
        entries: [...event.entries],
        live: message,
        running: event.run !== undefined,
        retry:
          event.generation?.retry === undefined
            ? undefined
            : { attempt: event.generation.attempt },
        queue: state.queue,
      };
    }
    case "run_start":
      return { ...state, running: true, failures: [], runEnded: false };
    case "run_end":
      return {
        ...state,
        running: false,
        live: undefined,
        retry: undefined,
        runEnded: true,
      };
    case "message_start":
      return event.message.role === "assistant"
        ? { ...state, live: event.message, retry: undefined }
        : state;
    case "message_update":
      return state.live === undefined
        ? state
        : { ...state, live: applyChanges(state.live, event.changes) };
    case "message_end":
      return {
        ...state,
        entries: [...state.entries, event.entry],
        live: event.entry.kind === "pi.assistant" ? undefined : state.live,
      };
    case "entry_appended":
      return { ...state, entries: [...state.entries, event.entry] };
    case "auto_retry_start":
      return {
        ...state,
        retry: { attempt: event.attempt },
      };
    case "auto_retry_end":
      return { ...state, retry: undefined };
    case "queue":
      return { ...state, queue: event.items };
    case "submission": {
      const { record } = event;
      const seenSubmissions = state.seenSubmissions.includes(record.id)
        ? state.seenSubmissions
        : [...state.seenSubmissions, record.id];
      const failed =
        record.type === "input" &&
        record.status === "unanswered" &&
        record.reason !== "aborted";
      return {
        ...state,
        seenSubmissions,
        failures: failed ? [...state.failures, record] : state.failures,
      };
    }
    default:
      return state;
  }
}

function applyChanges(
  message: AssistantMessage,
  changes: readonly MessageChange[],
): AssistantMessage {
  let next = message;
  for (const change of changes) {
    if (change.type === "message") {
      next = change.message;
      continue;
    }
    const content = [...next.content];
    switch (change.type) {
      case "text_start":
      case "thinking_start":
      case "toolcall_start":
      case "block":
        content[change.contentIndex] = change.block;
        break;
      case "text_delta": {
        const block = content[change.contentIndex];
        if (block?.type === "text") {
          content[change.contentIndex] = {
            ...block,
            text: block.text + change.delta,
          };
        }
        break;
      }
      case "thinking_delta": {
        const block = content[change.contentIndex];
        if (block?.type === "thinking") {
          content[change.contentIndex] = {
            ...block,
            thinking: block.thinking + change.delta,
          };
        }
        break;
      }
      case "toolcall_delta":
        break;
    }
    next = { ...next, content };
  }
  return next;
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
      attachments: AttachmentDto[];
      answers?: AnsweredQuestion | undefined;
    }
  | {
      role: "agent";
      key: string;
      text: string;
      from: Extract<DeskMessageSender, { type: "agent" }>;
      sentAt: string | undefined;
      quotes: QuotedMessage[];
      attachments: AttachmentDto[];
    }
  | {
      role: "sent";
      key: string;
      to: string;
      toScope: boolean;
      text: string;
      quotes: string[];
      status: "sending" | "sent" | "failed";
      error: string | undefined;
    }
  | {
      role: "assistant";
      key: string;
      text: string;
      parts: AssistantPart[];
      /** `interrupted`: a restart cut the answer off, and the next one starts it again. */
      status: "writing" | "done" | "stopped" | "interrupted" | "error";
    }
  | {
      role: "subagent";
      key: string;
      name: string;
      status: "answered" | "failed";
      text: string;
    }
  | {
      role: "question";
      key: string;
      questionId: string | undefined;
      question: string;
      status: "sending" | "sent" | "failed";
      error: string | undefined;
    }
  | {
      role: "people";
      key: string;
      text: string;
      sentAt: string | undefined;
      quotes: QuotedMessage[];
      status: "sending" | "sent" | "failed";
      error: string | undefined;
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
          answers: data?.answers,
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
        ...peopleMessages(key, model, toolResults),
        ...questionMessages(key, model, toolResults),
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
    while (
      messages[nextIndex]?.role === "sent" ||
      messages[nextIndex]?.role === "people" ||
      messages[nextIndex]?.role === "question"
    )
      nextIndex++;
    const next = messages[nextIndex];
    const continued =
      next?.role === "assistant" || (next === undefined && state.running);
    // A failed attempt that the model retried is not the answer.
    if (message.status === "error" && continued) return [];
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
      if (block.text === "") continue;
      if (last?.type === "text") {
        last.text += block.text;
      } else {
        parts.push({ type: "text", text: block.text });
      }
    } else if (
      block.type === "toolCall" &&
      block.name !== SEND_MESSAGE_TOOL &&
      block.name !== MESSAGE_PEOPLE_TOOL &&
      block.name !== ASK_PEOPLE_TOOL
    ) {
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
    return [
      {
        role: "sent",
        key: `${key}-${block.id}`,
        to: recipient,
        toScope: typeof to !== "string",
        text: trimmed,
        quotes,
        status:
          result === undefined ? "sending" : result.isError ? "failed" : "sent",
        error: result?.isError === true ? messageText(result) : undefined,
      },
    ];
  });
}

function peopleMessages(
  key: string,
  message: AssistantMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
): Extract<ChatMessage, { role: "people" }>[] {
  if (message.stopReason !== "toolUse") return [];
  return message.content.flatMap((block) => {
    if (block.type !== "toolCall" || block.name !== MESSAGE_PEOPLE_TOOL) {
      return [];
    }
    const { text } = block.arguments;
    if (typeof text !== "string") return [];
    const result = toolResults.get(block.id);
    const details = PeopleMessageDetails.safeParse(result?.details).data;
    return [
      {
        role: "people",
        key: `${key}-${block.id}`,
        text: text.trim(),
        sentAt:
          result === undefined
            ? undefined
            : new Date(result.timestamp).toISOString(),
        quotes: details?.quotes ?? [],
        status:
          result === undefined ? "sending" : result.isError ? "failed" : "sent",
        error: result?.isError === true ? messageText(result) : undefined,
      },
    ];
  });
}

const PeopleMessageDetails = z.object({ quotes: z.array(QuotedMessage) });

const QuestionDetails = z.object({ question: z.string() });

function questionMessages(
  key: string,
  message: AssistantMessage,
  toolResults: ReadonlyMap<string, ToolResultMessage>,
): Extract<ChatMessage, { role: "question" }>[] {
  if (message.stopReason !== "toolUse") return [];
  return message.content.flatMap((block) => {
    if (block.type !== "toolCall" || block.name !== ASK_PEOPLE_TOOL) {
      return [];
    }
    const { question } = block.arguments;
    if (typeof question !== "string") return [];
    const result = toolResults.get(block.id);
    return [
      {
        role: "question",
        key: `${key}-${block.id}`,
        questionId: QuestionDetails.safeParse(result?.details).data?.question,
        question: question.trim(),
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
