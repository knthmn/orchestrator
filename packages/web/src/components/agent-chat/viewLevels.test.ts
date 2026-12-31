import { describe, expect, it } from "vite-plus/test";

import type { ChatMessage } from "./chatState";
import { entryLevel, rowKeyFor, viewRows } from "./viewLevels";

const person = (key: string, text: string): ChatMessage => ({
  role: "user",
  key,
  text,
  from: { type: "user", userId: "u", name: "Ann" },
  sentAt: "2026-12-09T09:15:00.000Z",
  quotes: [],
  attachments: [],
});

const trigger = (key: string): ChatMessage => ({
  role: "user",
  key,
  text: "CI passed",
  from: { type: "trigger", triggerId: "t", name: "ci-watch" },
  sentAt: "2026-12-09T10:05:00.000Z",
  quotes: [],
  attachments: [],
});

const lead: ChatMessage = {
  role: "agent",
  key: "lead",
  text: "Please rebase.",
  from: { type: "agent", agentId: "a", name: "Lead" },
  sentAt: "2026-12-09T10:20:00.000Z",
  quotes: [],
  attachments: [],
};

const step = (
  key: string,
  text: string,
  toolCalls: number,
  status: "done" | "writing" | "stopped" | "error" = "done",
): ChatMessage => ({
  role: "assistant",
  key,
  text,
  parts: [
    ...(text === "" ? [] : [{ type: "text" as const, text }]),
    ...Array.from({ length: toolCalls }, (_, index) => ({
      type: "tool" as const,
      id: `${key}-${String(index)}`,
      name: "bash",
      input: {},
      status: "done" as const,
      output: "ok",
    })),
  ],
  toolCalls,
  sentAt: "2026-12-09T09:20:00.000Z",
  status,
});

const transcript: ChatMessage[] = [
  person("p1", "Add retries?"),
  step("s1", "Reading the client.", 2),
  step("r1", "Retries are in.", 0),
  trigger("t1"),
  step("s2", "", 1),
  lead,
  {
    role: "sent",
    key: "sent",
    to: "lead",
    toScope: false,
    text: "Rebased.",
    quotes: [],
    attachments: [],
    status: "sent",
    error: undefined,
  },
  person("p2", "Lint too, please."),
];

describe("view levels", () => {
  it("classifies entries by their own type", () => {
    expect(transcript.map(entryLevel)).toEqual([
      "people",
      "all",
      "people",
      "team",
      "all",
      "team",
      "team",
      "people",
    ]);
  });

  it("never shows text from a stopped or failed step at the People level", () => {
    expect(entryLevel(step("x", "Partial", 0, "stopped"))).toBe("all");
    expect(entryLevel(step("y", "Broken", 0, "error"))).toBe("all");
    expect(entryLevel(step("z", "Typing", 0, "writing"))).toBe("all");
  });

  it("folds what a level hides into one row between visible entries", () => {
    const rows = viewRows(transcript, "people", false);

    expect(
      rows.map((row) =>
        row.type === "message"
          ? row.message.key
          : `fold:${String(row.members.length)}`,
      ),
    ).toEqual(["p1", "fold:1", "r1", "fold:4", "p2"]);
    const fold = rows[3];
    expect(fold).toMatchObject({
      type: "fold",
      toolCalls: 1,
      messages: 2,
      senders: [
        { type: "sender", from: { type: "trigger" } },
        { type: "sender", from: { type: "agent", name: "Lead" } },
      ],
      first: "2026-12-09T09:20:00.000Z",
      last: "2026-12-09T10:20:00.000Z",
      running: undefined,
    });
  });

  it("orders the senders of a fold by how many messages they sent", () => {
    const rows = viewRows(
      [person("p1", "Go"), trigger("t1"), lead, { ...lead, key: "lead2" }],
      "people",
      false,
    );
    expect(rows[1]).toMatchObject({
      type: "fold",
      messages: 3,
      senders: [
        { type: "sender", from: { type: "agent", name: "Lead" } },
        { type: "sender", from: { type: "trigger" } },
      ],
    });
  });

  it("shows more at Team and everything at All", () => {
    expect(
      viewRows(transcript, "team", false).filter(
        (row) => row.type === "message",
      ),
    ).toHaveLength(6);
    expect(
      viewRows(transcript, "all", false).every((row) => row.type === "message"),
    ).toBe(true);
  });

  it("keeps the rows it has shown as later messages arrive, also during a run", () => {
    for (const level of ["people", "team", "all"] as const) {
      for (let length = 1; length < transcript.length; length++) {
        const shorter = viewRows(transcript.slice(0, length), level, true);
        const longer = viewRows(transcript, level, false);
        const settled =
          shorter.at(-1)?.type === "fold" ? shorter.slice(0, -1) : shorter;
        expect(longer.slice(0, settled.length).map((row) => row.key)).toEqual(
          settled.map((row) => row.key),
        );
      }
    }
  });

  it("shows a step that is still being written in the trailing fold, not as a reply", () => {
    const rows = viewRows(
      [person("p1", "Go"), step("live", "Looking", 0, "writing")],
      "people",
      true,
    );
    expect(rows.map((row) => row.type)).toEqual(["message", "fold"]);
  });

  it("shows the running step on the last folded row", () => {
    const running = step("s1", "", 1);
    if (running.role === "assistant") {
      running.parts = running.parts.map((part) =>
        part.type === "tool" ? { ...part, status: "running" } : part,
      );
    }
    const rows = viewRows([person("p1", "Go"), running], "people", true);
    expect(rows.at(-1)).toMatchObject({
      type: "fold",
      running: { type: "tool", name: "bash" },
    });
  });

  it("finds the row that holds an entry at any level", () => {
    const people = viewRows(transcript, "people", false);
    expect(rowKeyFor(people, 4)).toBe(people[3]?.key);
    expect(rowKeyFor(viewRows(transcript, "all", false), 4)).toBe("message-4");
  });
});
