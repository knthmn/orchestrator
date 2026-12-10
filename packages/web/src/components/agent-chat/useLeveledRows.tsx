import { useState } from "react";

import type { ViewLevel } from "@/definitions/agent.defn";

import { ChatMessageView } from "./ChatMessageView";
import {
  type ChatScrollerRow,
  measureAnchor,
  type ScrollAnchor,
} from "./ChatScroller";
import type { ChatMessage } from "./chatState";
import { FoldRow } from "./ViewLevelControls";
import { firstIndex, rowKeyFor, viewRows } from "./viewLevels";

export function useLeveledRows({
  messages,
  level,
  running,
  agentLabel,
  transcript = false,
  keyOffset = 0,
}: {
  messages: readonly ChatMessage[];
  level: ViewLevel;
  running: boolean;
  agentLabel: string;
  transcript?: boolean;
  keyOffset?: number;
}): {
  rows: ChatScrollerRow[];
  anchor: ScrollAnchor | undefined;
  setContainer: (element: HTMLElement | null) => void;
  beforeLevelChange: () => void;
} {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<ScrollAnchor>();
  const [pending, setPending] = useState<
    { atEnd: boolean; index: number | undefined; offset: number } | undefined
  >();
  const view = viewRows(messages, level, running, keyOffset);
  const [shownLevel, setShownLevel] = useState(level);
  if (shownLevel !== level) {
    setShownLevel(level);
    setOpen(new Set());
    setPending(undefined);
    if (pending !== undefined) {
      const key =
        pending.index === undefined
          ? undefined
          : rowKeyFor(view, pending.index);
      setAnchor((previous) => {
        const nonce = (previous?.nonce ?? 0) + 1;
        if (pending.atEnd || key === undefined) return { kind: "end", nonce };
        return { kind: "offset", key, offset: pending.offset, nonce };
      });
    }
  }

  const beforeLevelChange = () => {
    const measured = measureAnchor(container, undefined);
    if (measured === undefined) return;
    const row = view.find((item) => item.key === measured.key);
    setPending({
      atEnd: measured.atEnd,
      index: row === undefined ? undefined : firstIndex(row),
      offset: measured.offset,
    });
  };

  const rows = view.map((row): ChatScrollerRow => {
    if (row.type === "message") {
      return {
        key: row.key,
        content: (
          <ChatMessageView
            message={row.message}
            agentLabel={agentLabel}
            transcript={transcript}
          />
        ),
      };
    }
    const isOpen = open.has(row.key);
    return {
      key: row.key,
      content: (
        <FoldRow
          row={row}
          open={isOpen}
          onToggle={() => {
            const measured = measureAnchor(container, row.key);
            setOpen((previous) => {
              const next = new Set(previous);
              if (next.has(row.key)) next.delete(row.key);
              else next.add(row.key);
              return next;
            });
            if (measured !== undefined && !measured.atEnd) {
              setAnchor((previous) => ({
                kind: "offset",
                key: row.key,
                offset: measured.offset,
                nonce: (previous?.nonce ?? 0) + 1,
              }));
            }
          }}
        >
          {row.members.map((member) => (
            <ChatMessageView
              key={member.message.key}
              message={member.message}
              agentLabel={agentLabel}
              transcript={transcript}
            />
          ))}
        </FoldRow>
      ),
    };
  });

  return { rows, anchor, setContainer, beforeLevelChange };
}
