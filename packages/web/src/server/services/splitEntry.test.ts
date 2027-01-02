import type { EntryRecord } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import { joinEntry, splitEntry } from "@/server/services/splitEntry";

const entry = {
  id: 2,
  conversationId: 1,
  kind: "pi.assistant",
  model: [
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "private", thinkingSignature: "sig" },
        { type: "text", text: "Done." },
        {
          type: "toolCall",
          id: "call",
          name: "bash",
          arguments: { command: "ls -la", nested: { deep: ["value", 5] } },
        },
      ],
      stopReason: "toolUse",
      timestamp: 1_767_000_000_000,
    },
  ],
} as unknown as EntryRecord;

describe("splitEntry", () => {
  it("moves text out, keeps thinking in the record and copies tool arguments", () => {
    const original = JSON.stringify(entry);
    const split = splitEntry(entry);

    expect(split.kind).toBe("pi.assistant");
    expect(split.at).toEqual(new Date(1_767_000_000_000));
    expect(split.texts).toEqual([
      {
        position: 0,
        type: "assistant",
        tool: null,
        path: "0.1",
        at: new Date(1_767_000_000_000),
        text: "Done.",
      },
      {
        position: 1,
        type: "tool_call",
        tool: "bash",
        path: null,
        at: new Date(1_767_000_000_000),
        text: "ls -la\nvalue\n5",
      },
    ]);
    expect(JSON.stringify(split.record)).toContain("private");
    expect(JSON.stringify(split.record)).not.toContain("Done.");
    expect(JSON.stringify(entry)).toBe(original);
    expect(
      JSON.stringify(joinEntry(split.record, split.texts, split.images)),
    ).toBe(original);
  });

  it("copies deeply nested tool arguments", () => {
    let nested: unknown = "deepest";
    for (let depth = 0; depth < 20_000; depth += 1) nested = [nested];
    const deep = {
      ...entry,
      model: [
        {
          role: "assistant",
          content: [
            { type: "toolCall", id: "call", name: "x", arguments: { nested } },
          ],
          timestamp: 1,
        },
      ],
    } as unknown as EntryRecord;

    expect(splitEntry(deep).texts[0]?.text).toBe("deepest");
  });

  it("leaves an entry without a model unchanged", () => {
    const plain = { id: 3, conversationId: 1, kind: "note", data: "x" };
    const split = splitEntry(plain as unknown as EntryRecord);

    expect(split).toEqual({
      kind: "note",
      at: null,
      record: plain,
      texts: [],
      images: [],
    });
  });
});
