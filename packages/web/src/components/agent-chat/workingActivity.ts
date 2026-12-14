import type { AssistantPart, ChatMessage } from "./chatState";

type ToolPart = Extract<AssistantPart, { type: "tool" }>;

export type WorkingActivity =
  | {
      type: "tool";
      name: string;
      input: Record<string, unknown>;
      since: string | undefined;
    }
  | { type: "writing"; since: string | undefined }
  | { type: "thinking"; since: string | undefined }
  | { type: "waiting" };

export function workingActivity(
  messages: readonly ChatMessage[],
  running: boolean,
): WorkingActivity {
  if (!running) return { type: "waiting" };
  let end = messages.length;
  while (end > 0 && messages[end - 1]?.role === "sent") end--;
  const sending = messages
    .slice(end)
    .findLast(
      (message): message is Extract<ChatMessage, { role: "sent" }> =>
        message.role === "sent" && message.status === "sending",
    );
  const last = messages[end - 1];
  if (last?.role !== "assistant") return { type: "thinking", since: undefined };
  const tool = last.parts.findLast(
    (part): part is ToolPart =>
      part.type === "tool" && part.status === "running",
  );
  if (tool !== undefined) {
    return {
      type: "tool",
      name: tool.name,
      input: tool.input,
      since: last.sentAt,
    };
  }
  if (sending !== undefined) {
    return {
      type: "tool",
      name: "send_message",
      input: { to: sending.to },
      since: last.sentAt,
    };
  }
  if (last.status === "writing") {
    return last.parts.at(-1)?.type === "thinking"
      ? { type: "thinking", since: last.sentAt }
      : { type: "writing", since: last.sentAt };
  }
  return { type: "thinking", since: undefined };
}

export function stringInput(
  input: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = input[key];
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return undefined;
  const line = value.trim().split("\n", 1)[0] ?? "";
  return line === "" ? undefined : line;
}
