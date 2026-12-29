import { randomUUID } from "node:crypto";

import { expect, it } from "vite-plus/test";

import { createFakeClaude } from "@/server/testFakeClaude";
import {
  closeClaudeProcesses,
  runClaudeRequest,
} from "@/server/vendor/pi-claude-code/claude-cli";
import type { NativeFrame } from "@/server/vendor/pi-claude-code/native-types";

it.each(["thinking", "redacted", "visible"] as const)(
  "uses the correct process after a %s response to a tool result",
  async (afterTool) => {
    const fake = createFakeClaude({ afterTool });
    const sessionId = randomUUID();
    const frames: NativeFrame[] = [];
    const ask = async (content: NativeFrame["message"]["content"]) => {
      const user: NativeFrame = {
        type: "user",
        message: { role: "user", content },
      };
      frames.push(user);
      const { message } = await runClaudeRequest({
        sessionId,
        model: "synthetic",
        baseEnv: { PATH: process.env["PATH"] },
        env: {
          PI_CLAUDE_CODE_COMMAND: fake.command,
          CLAUDE_CODE_OAUTH_TOKEN: "synthetic",
        },
        frames,
        systemPrompt: "test",
        manifest: [],
        extraBody: {},
      });
      user.shouldQuery = false;
      frames.push({
        type: "assistant",
        message: {
          role: "assistant",
          model: "synthetic",
          content: message.content,
        },
      });
      return message.content;
    };
    try {
      const [tool] = await ask([{ type: "text", text: "call-tool" }]);
      if (tool?.type !== "tool_use") throw new Error("Expected a tool call");
      const result = await ask([
        { type: "tool_result", tool_use_id: tool.id, content: "done" },
      ]);
      expect(result.map((block) => block.type)).toEqual(
        afterTool === "redacted"
          ? ["redacted_thinking"]
          : afterTool === "visible"
            ? ["thinking", "text"]
            : ["thinking"],
      );
      expect(await ask([{ type: "text", text: "next" }])).toEqual([
        { type: "text", text: "OK" },
      ]);
      await ask([{ type: "text", text: "continue" }]);
      const pids = fake.calls().map((call) => call.pid);
      expect(pids).toHaveLength(4);
      expect(pids[0]).not.toBe(pids[1]);
      expect(pids[1] === pids[2]).toBe(afterTool === "visible");
      expect(pids[2]).toBe(pids[3]);
    } finally {
      await closeClaudeProcesses(sessionId);
    }
  },
);
