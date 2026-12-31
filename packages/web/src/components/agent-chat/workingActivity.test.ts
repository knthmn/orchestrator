import { describe, expect, it } from "vite-plus/test";

import type { ChatMessage } from "./chatState";
import { stringInput, workingActivity } from "./workingActivity";

const answer = (
  parts: Extract<ChatMessage, { role: "assistant" }>["parts"],
  status: "writing" | "done" = "writing",
): ChatMessage => ({
  role: "assistant",
  key: "a",
  text: "",
  parts,
  toolCalls: 0,
  sentAt: "2026-12-09T09:20:00.000Z",
  status,
});

describe("workingActivity", () => {
  it("waits for subagents when the main conversation does not run", () => {
    expect(workingActivity([], false)).toEqual({ type: "waiting" });
  });

  it("names the running tool call", () => {
    expect(
      workingActivity(
        [
          answer([
            {
              type: "tool",
              id: "1",
              name: "read",
              input: { path: "a.ts" },
              status: "done",
              output: "",
            },
            {
              type: "tool",
              id: "2",
              name: "bash",
              input: { command: "vp test" },
              status: "running",
              output: undefined,
            },
          ]),
        ],
        true,
      ),
    ).toEqual({
      type: "tool",
      name: "bash",
      input: { command: "vp test" },
      since: "2026-12-09T09:20:00.000Z",
    });
  });

  it("tells thinking from writing by the last part", () => {
    expect(
      workingActivity([answer([{ type: "thinking", text: "Hm" }])], true),
    ).toMatchObject({ type: "thinking" });
    expect(
      workingActivity([answer([{ type: "text", text: "Done" }])], true),
    ).toMatchObject({ type: "writing" });
  });

  it("is thinking before the first answer arrives", () => {
    expect(workingActivity([], true)).toEqual({
      type: "thinking",
      since: undefined,
    });
  });
});

describe("stringInput", () => {
  it("keeps the first line of a string or a number", () => {
    expect(stringInput({ command: " ls\nrm -rf x" }, "command")).toBe("ls");
    expect(stringInput({ number: 29 }, "number")).toBe("29");
    expect(stringInput({ command: "" }, "command")).toBeUndefined();
    expect(stringInput({ command: {} }, "command")).toBeUndefined();
  });
});

describe("workingActivity while sending", () => {
  it("says it sends a message while a send_message call is open", () => {
    expect(
      workingActivity(
        [
          answer([{ type: "text", text: "Telling the lead." }]),
          {
            role: "sent",
            key: "s",
            to: "Lead",
            toScope: false,
            text: "Done",
            quotes: [],
            attachments: [],
            status: "sending",
            error: undefined,
          },
        ],
        true,
      ),
    ).toEqual({
      type: "tool",
      name: "send_message",
      input: { to: "Lead" },
      since: "2026-12-09T09:20:00.000Z",
    });
  });
});
