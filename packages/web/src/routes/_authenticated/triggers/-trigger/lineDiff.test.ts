import { describe, expect, it } from "vite-plus/test";

import { showHidden } from "./hiddenCharacters";
import { collapseSame, diffLines } from "./lineDiff";

const show = (before: string, after: string) =>
  diffLines(before, after).map(
    ({ type, text }) =>
      `${{ same: " ", added: "+", removed: "-" }[type]}${text}`,
  );

describe("diffLines", () => {
  it("marks changed lines between unchanged ones", () => {
    expect(show("a\nb\nc\nd", "a\nx\nc\ny\nd")).toEqual([
      " a",
      "-b",
      "+x",
      " c",
      "+y",
      " d",
    ]);
  });

  it("handles repeated lines, equal code and a trailing newline", () => {
    expect(show("a\na", "a\na\na")).toEqual([" a", " a", "+a"]);
    expect(show("a\nb\n", "a\nb")).toEqual([" a", " b"]);
  });

  it("keeps every line of code that is too long to compare", () => {
    const before = Array.from({ length: 3000 }, (_, i) => `old ${String(i)}`);
    const after = Array.from({ length: 3000 }, (_, i) => `new ${String(i)}`);
    const lines = diffLines(before.join("\n"), after.join("\n"));
    expect(lines.filter((line) => line.type === "removed")).toHaveLength(3000);
    expect(lines.filter((line) => line.type === "added")).toHaveLength(3000);
  });
});

it("collapses unchanged lines away from a change", () => {
  const lines = diffLines("a\nb\nc\nd\ne", "a\nb\nc\nd\nx");
  expect(collapseSame(lines, 1)).toEqual([
    { type: "skipped", count: 3 },
    {
      type: "lines",
      lines: [
        { type: "same", text: "d" },
        { type: "removed", text: "e" },
        { type: "added", text: "x" },
      ],
    },
  ]);
});

it("shows every line break of JavaScript as a line and names hidden characters", () => {
  expect(diffLines("a", "// a\u2028leak()\rmore()")).toEqual([
    { type: "removed", text: "a" },
    { type: "added", text: "// a" },
    { type: "added", text: "leak()" },
    { type: "added", text: "more()" },
  ]);
  expect(showHidden("a\u202eb\tc")).toBe("a\\u{202e}b\tc");
});
