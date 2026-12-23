const COMPARED_CELLS_MAX = 4_000_000;

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

export interface DiffLine {
  type: "same" | "added" | "removed";
  text: string;
}

export type DiffPart =
  | { type: "lines"; lines: DiffLine[] }
  | { type: "skipped"; count: number };

function compare(before: string[], after: string[]): DiffLine[] {
  const removed = before.map((text): DiffLine => ({ type: "removed", text }));
  const added = after.map((text): DiffLine => ({ type: "added", text }));
  const width = after.length + 1;
  if ((before.length + 1) * width > COMPARED_CELLS_MAX)
    return [...removed, ...added];
  const common = new Uint32Array((before.length + 1) * width);
  const at = (row: number, column: number) => common[row * width + column] ?? 0;
  for (let row = before.length - 1; row >= 0; row--)
    for (let column = after.length - 1; column >= 0; column--)
      common[row * width + column] =
        before[row] === after[column]
          ? at(row + 1, column + 1) + 1
          : Math.max(at(row + 1, column), at(row, column + 1));
  const lines: DiffLine[] = [];
  let row = 0;
  let column = 0;
  while (row < before.length && column < after.length) {
    const text = before[row] ?? "";
    if (text === after[column]) {
      lines.push({ type: "same", text });
      row++;
      column++;
    } else if (at(row + 1, column) >= at(row, column + 1)) {
      lines.push({ type: "removed", text });
      row++;
    } else {
      lines.push({ type: "added", text: after[column] ?? "" });
      column++;
    }
  }
  return [...lines, ...removed.slice(row), ...added.slice(column)];
}

export function diffLines(before: string, after: string): DiffLine[] {
  const old = before.trimEnd().split(LINE_BREAK);
  const next = after.trimEnd().split(LINE_BREAK);
  const shortest = Math.min(old.length, next.length);
  let start = 0;
  while (start < shortest && old[start] === next[start]) start++;
  let end = 0;
  while (end < shortest - start && old.at(-1 - end) === next.at(-1 - end))
    end++;
  const same = (text: string): DiffLine => ({ type: "same", text });
  return [
    ...old.slice(0, start).map(same),
    ...compare(
      old.slice(start, old.length - end),
      next.slice(start, next.length - end),
    ),
    ...old.slice(old.length - end).map(same),
  ];
}

export function collapseSame(lines: DiffLine[], context: number): DiffPart[] {
  const isNear = new Uint8Array(lines.length);
  lines.forEach((line, index) => {
    if (line.type !== "same")
      isNear.fill(1, Math.max(0, index - context), index + context + 1);
  });
  const parts: DiffPart[] = [];
  lines.forEach((line, index) => {
    const last = parts.at(-1);
    if (isNear[index] === 1) {
      if (last?.type === "lines") last.lines.push(line);
      else parts.push({ type: "lines", lines: [line] });
    } else if (last?.type === "skipped") last.count++;
    else parts.push({ type: "skipped", count: 1 });
  });
  return parts;
}
