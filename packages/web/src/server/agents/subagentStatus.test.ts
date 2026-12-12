import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  type DocumentReader,
  LiveDoc,
} from "@earendil-works/pi-durable";
import { describe, expect, it, vi } from "vite-plus/test";

import { listSubagents, SubagentsDoc } from "./subagentExtension";

describe("subagent display status", () => {
  it("exposes an existing run failure without marking a running retry as failed", async () => {
    const registry = {
      agents: {
        reviewer: {
          conversationId: 2,
          poolId: null,
          tools: [],
          task: "Review",
          spawnedAt: 0,
          reported: [],
        },
      },
    };
    const failure = {
      taskId: 1,
      inputs: [],
      reason: "model_error",
      detail: "Unavailable",
    };
    let running = false;
    const snapshot = vi.fn((doc: unknown, id: number) => {
      if (doc === SubagentsDoc)
        return Promise.resolve(id === 1 ? registry : undefined);
      if (doc === LiveDoc)
        return Promise.resolve({
          runFailure: failure,
          ...(running ? { run: { taskId: 2, inputs: [], turns: 0 } } : {}),
        });
      return Promise.resolve(undefined);
    });
    const read = {
      snapshot: snapshot as unknown as DocumentReader["snapshot"],
    };
    expect(
      (await listSubagents(read, 1 as ConversationId, BACKGROUND_CONTEXT))[0]
        ?.status,
    ).toBe("failed");
    failure.reason = "aborted";
    expect(
      (await listSubagents(read, 1 as ConversationId, BACKGROUND_CONTEXT))[0]
        ?.status,
    ).toBe("idle");
    failure.reason = "model_error";
    running = true;
    expect(
      (await listSubagents(read, 1 as ConversationId, BACKGROUND_CONTEXT))[0]
        ?.status,
    ).toBe("working");
  });
});
