import { Trans } from "@lingui/react/macro";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockContent,
  CodeBlockLine,
} from "@/components/ui/code-block";

import { showHidden } from "./hiddenCharacters";
import { collapseSame, type DiffLine, diffLines } from "./lineDiff";

const CONTEXT_LINES = 3;

export function HandlerDiff({
  before,
  after,
}: {
  before: string;
  after: string;
}) {
  const [showsAll, setShowsAll] = useState(false);
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  const parts = collapseSame(lines, CONTEXT_LINES);
  const isCollapsed = parts.some((part) => part.type === "skipped");
  return (
    <div className="space-y-1">
      <CodeBlock size="sm">
        <CodeBlockContent wrap className="max-h-128">
          {showsAll
            ? lines.map((line, index) => <Line key={index} line={line} />)
            : parts.map((part, index) =>
                part.type === "skipped" ? (
                  <Skipped key={index} count={part.count} />
                ) : (
                  part.lines.map((line, position) => (
                    <Line
                      key={`${String(index)}-${String(position)}`}
                      line={line}
                    />
                  ))
                ),
              )}
        </CodeBlockContent>
      </CodeBlock>
      {isCollapsed ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2.5"
          aria-expanded={showsAll}
          onClick={() => {
            setShowsAll(!showsAll);
          }}
        >
          {showsAll ? (
            <Trans>Show only changes</Trans>
          ) : (
            <Trans>Show the whole handler</Trans>
          )}
        </Button>
      ) : null}
    </div>
  );
}

function Line({ line }: { line: DiffLine }) {
  const text = showHidden(line.text);
  return (
    <CodeBlockLine
      variant={line.type === "same" ? "default" : line.type}
      className="ps-6!"
    >
      {line.type === "same" ? (
        text
      ) : (
        <>
          <span className="sr-only select-none">
            {line.type === "added" ? (
              <Trans>Added:</Trans>
            ) : (
              <Trans>Removed:</Trans>
            )}{" "}
          </span>
          {text === "" ? "\n" : text}
        </>
      )}
    </CodeBlockLine>
  );
}

function Skipped({ count }: { count: number }) {
  return (
    <CodeBlockLine className="ps-6! font-sans text-muted-foreground select-none">
      {count === 1 ? (
        <Trans>1 unchanged line</Trans>
      ) : (
        <Trans>{count} unchanged lines</Trans>
      )}
    </CodeBlockLine>
  );
}
