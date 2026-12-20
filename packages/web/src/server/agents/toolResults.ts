import type { ToolExecutionResult } from "@earendil-works/pi-durable";

export function text(value: string): ToolExecutionResult {
  return { output: [{ type: "text", text: value }] };
}

export function json(value: unknown): ToolExecutionResult {
  return text(JSON.stringify(value, null, 2));
}

export function failure(message: string): ToolExecutionResult {
  return { output: [{ type: "text", text: message }], isError: true };
}

export const notAdministrator = failure(
  "You are not an administrator. A person grants this capability.",
);
