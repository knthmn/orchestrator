import { Trans } from "@lingui/react/macro";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";

const PREVIEW_LINES = 8;
const PREVIEW_SLACK = 2;

export function HandlerCode({ code }: { code: string }) {
  const lines = code.trimEnd().split("\n");
  const isLong = lines.length > PREVIEW_LINES + PREVIEW_SLACK;
  const [expanded, setExpanded] = useState(false);
  const count = lines.length;
  return (
    <div className="space-y-1">
      <CodeBlock size="sm">
        <CodeBlockContent>
          {(isLong && !expanded ? lines.slice(0, PREVIEW_LINES) : lines).join(
            "\n",
          )}
        </CodeBlockContent>
      </CodeBlock>
      {isLong ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2.5"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          {expanded ? (
            <Trans>Show less</Trans>
          ) : (
            <Trans>Show all {count} lines</Trans>
          )}
        </Button>
      ) : null}
    </div>
  );
}
