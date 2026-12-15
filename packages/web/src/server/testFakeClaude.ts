import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export type FakeClaudeCall = {
  pid: number;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  systemPrompt: string;
  prompt: string;
  extraBody: Record<string, unknown>;
};

export type FakeClaude = {
  command: string;
  calls: () => FakeClaudeCall[];
};

const SCRIPT = String.raw`#!/usr/bin/env node
import readline from "node:readline";
import { appendFileSync, readFileSync } from "node:fs";

const log = process.env.FAKE_CLAUDE_LOG ?? new URL("./calls.jsonl", import.meta.url).pathname;
if (process.argv.includes("auth") && process.argv.includes("status")) {
  console.log(JSON.stringify({
    loggedIn: Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN),
    authMethod: process.env.CLAUDE_CODE_OAUTH_TOKEN ? "oauth_token" : "none",
  }));
  process.exit(0);
}
if (process.argv.includes("--version")) {
  console.log("9.9.9 (Claude Code)");
  process.exit(0);
}
const systemIndex = process.argv.indexOf("--system-prompt-file");
const systemPrompt = systemIndex >= 0 ? readFileSync(process.argv[systemIndex + 1], "utf8") : "";
const settingsIndex = process.argv.indexOf("--settings");
const settings = settingsIndex >= 0 ? JSON.parse(readFileSync(process.argv[settingsIndex + 1], "utf8")) : {};
const options = JSON.parse(readFileSync(new URL("./options.json", import.meta.url), "utf8"));

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  const frame = JSON.parse(line);
  if (frame.type === "control_request" && frame.request?.subtype === "initialize") {
    console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: frame.request_id, response: { models: [] } } }));
    continue;
  }
  if (frame.shouldQuery === false) {
    console.log(JSON.stringify({ type: "result", num_turns: 0 }));
    continue;
  }
  if (frame.type !== "user") continue;
  const content = frame.message?.content ?? [];
  const prompt = content.map((block) => block.text ?? (block.type === "tool_result" ? "[tool_result]" : "")).join("\n");
  appendFileSync(log, JSON.stringify({ pid: process.pid, args: process.argv.slice(2), cwd: process.cwd(), env: process.env, systemPrompt, prompt, extraBody: JSON.parse(settings.env?.CLAUDE_CODE_EXTRA_BODY ?? "{}") }) + "\n");
  const usage = { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 700, cache_creation_input_tokens: 70 };
  if (options.overage) {
    console.log(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", isUsingOverage: true } }));
  }
  if (prompt.includes("call-tool")) {
    const message = { id: "m_tool", role: "assistant", content: [{ type: "tool_use", id: "tool_1", name: "mcp__pi__get_weather", input: { city: "Sydney" } }], stop_reason: "tool_use", usage };
    console.log(JSON.stringify({ type: "stream_event", event: { type: "message_stop" } }));
    console.log(JSON.stringify({ type: "assistant", message }));
    console.log(JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true, usage }));
    continue;
  }
  if (options.afterTool && content.some((block) => block.type === "tool_result")) {
    const blocks = options.afterTool === "redacted" ? [{ type: "redacted_thinking", data: "synthetic" }] : [{ type: "thinking", thinking: "quiet", signature: "synthetic" }];
    if (options.afterTool === "visible") blocks.push({ type: "text", text: "OK" });
    const message = { role: "assistant", content: blocks, stop_reason: "end_turn", usage };
    console.log(JSON.stringify({ type: "stream_event", event: { type: "message_stop" } }));
    console.log(JSON.stringify({ type: "assistant", message }));
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, usage }));
    continue;
  }
  const text = prompt.includes("[tool_result]") ? "Sunny in Sydney." : "OK";
  const events = [
    { type: "message_start", message: { id: "m_text", role: "assistant", content: [], usage } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage },
    { type: "message_stop" },
  ];
  for (const event of events) console.log(JSON.stringify({ type: "stream_event", event }));
  console.log(JSON.stringify({ type: "assistant", message: { id: "m_text", role: "assistant", content: [{ type: "text", text }], stop_reason: "end_turn", usage } }));
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, usage }));
}
`;

export function createFakeClaude(
  options: {
    overage?: boolean;
    afterTool?: "thinking" | "redacted" | "visible";
  } = {},
): FakeClaude {
  const root = join(process.cwd(), "test-results", "fake-claude");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "claude-"));
  const command = join(dir, "claude");
  writeFileSync(command, SCRIPT);
  chmodSync(command, 0o755);
  writeFileSync(join(dir, "options.json"), JSON.stringify(options));
  writeFileSync(join(dir, "calls.jsonl"), "");
  return {
    command,
    calls: () =>
      readFileSync(join(dir, "calls.jsonl"), "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as FakeClaudeCall),
  };
}
